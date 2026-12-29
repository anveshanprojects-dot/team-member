import 'dotenv/config'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { Server } from 'socket.io'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const RING_TIMEOUT_MS = 45_000
const MAX_CALL_DURATION_MS = 2 * 60 * 60 * 1000
const MAX_SDP_LENGTH = 100_000
const MAX_CANDIDATE_LENGTH = 4096

export function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export function normalizeDeclineReason(reason) {
  if (reason === 'media-error') return 'unavailable'
  if (reason === 'busy') return 'busy'
  return 'declined'
}

export function normalizeSupabaseConfig(env) {
  return {
    url: env.SUPABASE_URL?.trim() || '',
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
  }
}

export function sanitizeAuthErrorMessage(message) {
  if (typeof message !== 'string') return 'unknown error'
  return message
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g, '[redacted JWT]')
    .replace(/\b(?:sb_secret|sb_publishable)_[A-Za-z0-9_-]+\b/g, '[redacted Supabase key]')
    .replace(/[A-Za-z0-9._~+/-]{40,}/g, '[redacted value]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, 200) || 'unknown error'
}

export function createTurnCredentials(userId, sharedSecret, ttlSeconds = 10800, now = Date.now()) {
  if (!isUuid(userId) || typeof sharedSecret !== 'string' || sharedSecret.length < 32) {
    throw new Error('A valid user ID and a TURN shared secret of at least 32 characters are required.')
  }
  const ttl = Math.min(10800, Math.max(60, Number(ttlSeconds) || 10800))
  const username = `${Math.floor(now / 1000) + ttl}:${userId}`
  const credential = createHmac('sha1', sharedSecret).update(username).digest('base64')
  return { username, credential }
}

export function validateSignalPayload(payload) {
  if (!payload || !isUuid(payload.callId) || !['offer', 'answer', 'ice'].includes(payload.type)) return false
  if (payload.type === 'ice') {
    const candidate = payload.value
    return Boolean(candidate && typeof candidate.candidate === 'string' &&
      candidate.candidate.length > 0 && candidate.candidate.length <= MAX_CANDIDATE_LENGTH)
  }
  const description = payload.value
  return Boolean(description && description.type === payload.type &&
    typeof description.sdp === 'string' && description.sdp.length > 0 &&
    description.sdp.length <= MAX_SDP_LENGTH)
}

function getAllowedOrigins(env = process.env) {
  const configured = (env.WEB_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean)
  if (env.NODE_ENV === 'production' && configured.length === 0) {
    throw new Error('WEB_ORIGINS must contain the exact HTTPS website origin in production.')
  }
  if (configured.some((origin) => {
    try {
      return new URL(origin).origin !== origin || new URL(origin).protocol !== 'https:'
    } catch {
      return true
    }
  }) && env.NODE_ENV === 'production') {
    throw new Error('Production WEB_ORIGINS entries must be exact HTTPS origins.')
  }
  return new Set(configured.length ? configured : ['http://localhost:5173', 'http://127.0.0.1:5173'])
}

function isSecureRequest(request) {
  return request.socket.encrypted === true || request.headers['x-forwarded-proto'] === 'https'
}

function acknowledge(callback, response) {
  if (typeof callback === 'function') callback(response)
}

function addRateLimit(socket, event, maximum, windowMs) {
  const now = Date.now()
  const current = socket.data.rateLimits.get(event)
  if (!current || now - current.startedAt >= windowMs) {
    socket.data.rateLimits.set(event, { startedAt: now, count: 1 })
    return true
  }
  if (current.count >= maximum) return false
  current.count += 1
  return true
}

function safeFailure(socket, callback, code, message) {
  acknowledge(callback, { ok: false, code, message })
}

function getTokenExpiration(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    return Number(payload.exp)
  } catch {
    return 0
  }
}

export function createCallServer({ env = process.env } = {}) {
  const { url: supabaseUrl, serviceRoleKey } = normalizeSupabaseConfig(env)
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.')
  }
  const sharedSecret = env.TURN_SHARED_SECRET || ''
  if ((env.TURN_URL || env.TURN_URL_TLS) && sharedSecret.length < 32) {
    throw new Error('Configure a TURN_SHARED_SECRET of at least 32 characters before enabling TURN URLs.')
  }

  const allowedOrigins = getAllowedOrigins(env)
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const httpServer = createServer(async (request, response) => {
    const origin = request.headers.origin
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Vary', 'Origin')
      response.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
      response.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS')
    }
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Cache-Control', 'no-store')
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end()
      return
    }
    if (request.method === 'GET' && request.url === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }))
      return
    }
    if (request.method !== 'GET' || request.url !== '/ice-config') {
      response.writeHead(404).end()
      return
    }
    if (origin && !allowedOrigins.has(origin)) {
      response.writeHead(403).end()
      return
    }
    if (env.NODE_ENV === 'production' && !isSecureRequest(request)) {
      response.writeHead(426).end('HTTPS required')
      return
    }
    const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
    if (!token) {
      response.writeHead(401).end()
      return
    }
    let data
    try {
      const result = await adminClient.auth.getUser(token)
      if (result.error) throw result.error
      data = result.data
    } catch (error) {
      console.error(`Could not validate ICE-config request: ${sanitizeAuthErrorMessage(error.message)}`)
      response.writeHead(503).end('Authentication service unavailable')
      return
    }
    if (!data.user?.id) {
      response.writeHead(401).end()
      return
    }
    const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]
    if (env.TURN_URL || env.TURN_URL_TLS) {
      const { username, credential } = createTurnCredentials(
        data.user.id,
        sharedSecret,
        env.TURN_TTL_SECONDS,
      )
      iceServers.push({
        urls: [env.TURN_URL, env.TURN_URL_TLS].filter(Boolean),
        username,
        credential,
      })
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ iceServers }))
  })
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        callback(null, !origin || allowedOrigins.has(origin))
      },
      methods: ['GET', 'POST'],
    },
    allowRequest(request, callback) {
      const origin = request.headers.origin
      const allowed = (!origin || allowedOrigins.has(origin)) &&
        (env.NODE_ENV !== 'production' || isSecureRequest(request))
      callback(allowed ? null : 'Origin or transport not allowed', allowed)
    },
    maxHttpBufferSize: 256 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
  })

  const socketsByUser = new Map()
  const callsById = new Map()
  const reservationsById = new Map()
  const callByUser = new Map()
  const connectionAttempts = new Map()

  async function getAuthenticatedUser(token) {
    if (typeof token !== 'string' || token.length > 8192) return null
    try {
      const { data, error } = await adminClient.auth.getUser(token)
      if (error) {
        const code = typeof error.code === 'string' ? error.code : 'unknown'
        const detail = sanitizeAuthErrorMessage(error.message)
        console.error(`Signaling session validation failed with status ${error.status || 'unknown'}, code ${code}: ${detail}`)
        return null
      }
      return !data.user?.id ? null : data.user
    } catch (error) {
      console.error(`Could not validate signaling session: ${error.name || 'unknown error'}.`)
      return null
    }
  }

  async function usersMayCall(firstId, secondId) {
    const pair = `and(user_id.eq.${firstId},friend_id.eq.${secondId}),and(user_id.eq.${secondId},friend_id.eq.${firstId})`
    const { data: friendships, error: friendshipError } = await adminClient
      .from('friendships')
      .select('user_id,friend_id')
      .or(pair)
      .limit(2)
    if (friendshipError) throw friendshipError
    const hasFirstToSecond = friendships?.some((row) => row.user_id === firstId && row.friend_id === secondId)
    const hasSecondToFirst = friendships?.some((row) => row.user_id === secondId && row.friend_id === firstId)
    if (!hasFirstToSecond || !hasSecondToFirst) return false
    const blocks = `and(blocker_id.eq.${firstId},blocked_id.eq.${secondId}),and(blocker_id.eq.${secondId},blocked_id.eq.${firstId})`
    const { data: blocked, error: blockError } = await adminClient
      .from('blocked_users')
      .select('blocker_id')
      .or(blocks)
      .limit(1)
    if (blockError) throw blockError
    return !blocked?.length
  }

  async function refreshSocketIdentity(socket, token) {
    const user = await getAuthenticatedUser(token)
    if (!user || user.id !== socket.data.user.id) return false
    clearTimeout(socket.data.expirationTimer)
    socket.data.token = token
    const tokenExpiry = getTokenExpiration(token)
    if (Number.isFinite(tokenExpiry)) {
      const remaining = tokenExpiry * 1000 - Date.now()
      if (remaining <= 0) return false
      socket.data.expirationTimer = setTimeout(() => socket.disconnect(true), remaining)
    }
    return true
  }

  function peerSocketId(call, userId) {
    return userId === call.callerId ? call.callerSocketId : call.receiverSocketId
  }

  function releaseReservation(reservation) {
    clearTimeout(reservation.timer)
    reservationsById.delete(reservation.id)
    if (callByUser.get(reservation.callerId) === reservation.id) callByUser.delete(reservation.callerId)
    if (callByUser.get(reservation.receiverId) === reservation.id) callByUser.delete(reservation.receiverId)
  }

  function clearCall(call, event, payload, recipientIds = [call.callerSocketId, call.receiverSocketId]) {
    clearTimeout(call.timer)
    callsById.delete(call.id)
    callByUser.delete(call.callerId)
    callByUser.delete(call.receiverId)
    for (const socketId of new Set(recipientIds)) {
      if (socketId) io.to(socketId).emit(event, { callId: call.id, ...payload })
    }
  }

  io.use(async (socket, next) => {
    const address = socket.handshake.address
    const recent = connectionAttempts.get(address)
    const now = Date.now()
    if (connectionAttempts.size > 10_000) {
      for (const [ip, attempt] of connectionAttempts) {
        if (now - attempt.startedAt >= 60_000) connectionAttempts.delete(ip)
      }
    }
    if (recent && now - recent.startedAt < 60_000 && recent.count >= 40) {
      next(new Error('Too many connection attempts. Try again shortly.'))
      return
    }
    if (!recent || now - recent.startedAt >= 60_000) connectionAttempts.set(address, { startedAt: now, count: 1 })
    else recent.count += 1
    const user = await getAuthenticatedUser(socket.handshake.auth?.token)
    if (!user) {
      next(new Error('The call service could not verify your Pingr session. Refresh the page or sign in again.'))
      return
    }
    socket.data.user = { id: user.id }
    socket.data.token = socket.handshake.auth.token
    socket.data.rateLimits = new Map()
    next()
  })

  io.on('connection', (socket) => {
    const userId = socket.data.user.id
    const userSockets = socketsByUser.get(userId) || new Set()
    userSockets.add(socket.id)
    socketsByUser.set(userId, userSockets)
    void refreshSocketIdentity(socket, socket.data.token).then((valid) => {
      if (!valid) socket.disconnect(true)
    })

    socket.on('auth:update', async (payload, callback) => {
      if (!addRateLimit(socket, 'auth:update', 6, 60_000)) return acknowledge(callback, { ok: false })
      const valid = await refreshSocketIdentity(socket, payload?.token)
      acknowledge(callback, { ok: valid })
      if (!valid) socket.disconnect(true)
    })

    socket.on('call:invite', async (payload, callback) => {
      if (!addRateLimit(socket, 'call:invite', 5, 60_000)) {
        safeFailure(socket, callback, 'rate-limited', 'Too many calls. Wait a minute and try again.')
        return
      }
      const toUserId = payload?.toUserId
      const kind = payload?.kind
      if (!isUuid(toUserId) || toUserId === userId || !['audio', 'video'].includes(kind)) {
        safeFailure(socket, callback, 'invalid-request', 'The call request is invalid.')
        return
      }
      if (callByUser.has(userId)) {
        safeFailure(socket, callback, 'busy', 'Finish your current call before starting another.')
        return
      }
      if (callByUser.has(toUserId)) {
        safeFailure(socket, callback, 'busy', 'This person is on another call.')
        return
      }
      const targetSocketId = Array.from(socketsByUser.get(toUserId) || []).pop()
      if (!targetSocketId) {
        safeFailure(socket, callback, 'unavailable', 'This person is offline or unavailable.')
        return
      }
      const reservation = {
        id: randomUUID(),
        callerId: userId,
        receiverId: toUserId,
        callerSocketId: socket.id,
        receiverSocketId: targetSocketId,
        timer: null,
      }
      reservationsById.set(reservation.id, reservation)
      callByUser.set(userId, reservation.id)
      callByUser.set(toUserId, reservation.id)
      reservation.timer = setTimeout(() => releaseReservation(reservation), 10_000)
      if (!await refreshSocketIdentity(socket, socket.data.token)) {
        releaseReservation(reservation)
        safeFailure(socket, callback, 'unauthorized', 'Your sign-in expired. Sign in again to call.')
        socket.disconnect(true)
        return
      }
      try {
        if (!await usersMayCall(userId, toUserId)) {
          releaseReservation(reservation)
          safeFailure(socket, callback, 'forbidden', 'Calls are available only between accepted contacts who have not blocked each other.')
          return
        }
      } catch (error) {
        releaseReservation(reservation)
        console.error(`Could not check call authorization: ${error.message}`)
        safeFailure(socket, callback, 'unavailable', 'Could not verify contact permissions. Try again shortly.')
        return
      }
      if (reservationsById.get(reservation.id) !== reservation ||
        !socket.connected ||
        !io.sockets.sockets.has(targetSocketId)) {
        releaseReservation(reservation)
        safeFailure(socket, callback, 'unavailable', 'This person is no longer available.')
        return
      }
      clearTimeout(reservation.timer)
      reservationsById.delete(reservation.id)
      const call = {
        id: reservation.id,
        callerId: userId,
        receiverId: toUserId,
        callerSocketId: socket.id,
        receiverSocketId: targetSocketId,
        kind,
        accepted: false,
        timer: null,
      }
      callsById.set(call.id, call)
      callByUser.set(userId, call.id)
      callByUser.set(toUserId, call.id)
      call.timer = setTimeout(() => {
        if (callsById.get(call.id) !== call) return
        clearCall(call, 'call:missed', { reason: 'missed' })
      }, RING_TIMEOUT_MS)
      acknowledge(callback, { ok: true, callId: call.id })
      socket.emit('call:ringing', { callId: call.id })
      io.to(targetSocketId).emit('call:incoming', { callId: call.id, fromUserId: userId, kind })
    })

    socket.on('call:accept', (payload, callback) => {
      if (!addRateLimit(socket, 'call:accept', 12, 60_000)) return acknowledge(callback, { ok: false })
      const call = callsById.get(payload?.callId)
      if (!call || call.receiverId !== userId || call.receiverSocketId !== socket.id || call.accepted) {
        acknowledge(callback, { ok: false, message: 'This incoming call is no longer available.' })
        return
      }
      clearTimeout(call.timer)
      call.accepted = true
      call.timer = setTimeout(() => {
        if (callsById.get(call.id) === call) clearCall(call, 'call:ended', { reason: 'ended' })
      }, MAX_CALL_DURATION_MS)
      acknowledge(callback, { ok: true })
      io.to(call.callerSocketId).emit('call:accepted', { callId: call.id })
    })

    socket.on('call:decline', (payload, callback) => {
      if (!addRateLimit(socket, 'call:decline', 12, 60_000)) return acknowledge(callback, { ok: false })
      const call = callsById.get(payload?.callId)
      if (!call || call.receiverId !== userId || call.receiverSocketId !== socket.id || call.accepted) {
        acknowledge(callback, { ok: false })
        return
      }
      const reason = normalizeDeclineReason(payload?.reason)
      clearCall(call, 'call:declined', { reason }, [call.callerSocketId])
      acknowledge(callback, { ok: true })
    })

    socket.on('call:signal', (payload, callback) => {
      if (!addRateLimit(socket, 'call:signal', 180, 60_000)) {
        acknowledge(callback, { ok: false })
        return
      }
      const call = callsById.get(payload?.callId)
      const senderIsCaller = call?.callerId === userId && call?.callerSocketId === socket.id
      const senderIsReceiver = call?.receiverId === userId && call?.receiverSocketId === socket.id
      const isCorrectDirection = payload?.type === 'offer' ? senderIsCaller
        : payload?.type === 'answer' ? senderIsReceiver
          : senderIsCaller || senderIsReceiver
      if (!call?.accepted || !isCorrectDirection || !validateSignalPayload(payload)) {
        acknowledge(callback, { ok: false })
        return
      }
      io.to(peerSocketId(call, userId)).emit('call:signal', {
        callId: call.id,
        type: payload.type,
        value: payload.value,
      })
      acknowledge(callback, { ok: true })
    })

    socket.on('call:end', (payload, callback) => {
      if (!addRateLimit(socket, 'call:end', 18, 60_000)) return acknowledge(callback, { ok: false })
      const call = callsById.get(payload?.callId)
      const isParticipant = call && (
        (call.callerId === userId && call.callerSocketId === socket.id) ||
        (call.receiverId === userId && call.receiverSocketId === socket.id)
      )
      if (!isParticipant) return acknowledge(callback, { ok: false })
      const reason = !call.accepted && call.callerId === userId ? 'cancelled' : 'ended'
      const peerId = peerSocketId(call, userId)
      clearCall(call, 'call:ended', { reason }, [peerId])
      acknowledge(callback, { ok: true })
    })

    socket.on('disconnect', () => {
      clearTimeout(socket.data.expirationTimer)
      const remainingSockets = socketsByUser.get(userId)
      remainingSockets?.delete(socket.id)
      if (!remainingSockets?.size) socketsByUser.delete(userId)
      const callId = callByUser.get(userId)
      const reservation = callId && reservationsById.get(callId)
      if (reservation && (reservation.callerSocketId === socket.id || reservation.receiverSocketId === socket.id)) {
        releaseReservation(reservation)
      }
      const call = callId && callsById.get(callId)
      if (!call || (call.callerSocketId !== socket.id && call.receiverSocketId !== socket.id)) return
      const peerId = peerSocketId(call, userId)
      clearCall(call, 'call:ended', { reason: 'disconnected' }, [peerId])
    })
  })

  return { httpServer, io }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { httpServer } = createCallServer()
    const port = Number(process.env.PORT || 3001)
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`Pingr call signaling service listening on port ${port}.`)
    })
  } catch (error) {
    console.error(`Could not start the call signaling service: ${error.message}`)
    process.exitCode = 1
  }
}
