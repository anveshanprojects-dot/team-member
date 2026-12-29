import { useCallback, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { createSafetyCode } from './safetyCode.js'

const signalingUrl = import.meta.env.VITE_CALL_SIGNALING_URL?.replace(/\/+$/, '') || ''
const initialIceServers = [{ urls: 'stun:stun.l.google.com:19302' }]

function callStatusMessage(status) {
  if (status === 'busy') return 'This person is on another call.'
  if (status === 'declined') return 'The call was declined.'
  if (status === 'missed') return 'The call was not answered.'
  if (status === 'unavailable') return 'This person is unavailable.'
  if (status === 'network-failed') return 'The call ended because the network connection failed.'
  if (status === 'disconnected') return 'The other person disconnected.'
  if (status === 'media-error') return 'The other person could not access their microphone or camera.'
  return ''
}

export function useCalling({ session, supabase, notify, resolvePeer }) {
  const [call, setCall] = useState(null)
  const [quality, setQuality] = useState('unknown')
  const [signalingConnected, setSignalingConnected] = useState(false)
  const callRef = useRef(null)
  const tokenRef = useRef(session?.access_token)
  const socketRef = useRef(null)
  const peerConnectionRef = useRef(null)
  const localStreamRef = useRef(null)
  const remoteStreamRef = useRef(null)
  const pendingCandidatesRef = useRef([])
  const disconnectTimerRef = useRef(null)
  const restartingRef = useRef(false)
  const restartIceRef = useRef(null)
  const pendingInviteRef = useRef(null)
  const resolvePeerRef = useRef(resolvePeer)
  const peerConnectionStateRef = useRef('new')

  tokenRef.current = session?.access_token
  resolvePeerRef.current = resolvePeer

  const updateCall = useCallback((update) => {
    const current = callRef.current
    const next = typeof update === 'function' ? update(current) : update
    callRef.current = next
    setCall(next)
    return next
  }, [])

  const cleanupCall = useCallback(() => {
    window.clearTimeout(disconnectTimerRef.current)
    disconnectTimerRef.current = null
    restartingRef.current = false
    pendingCandidatesRef.current = []
    peerConnectionRef.current?.close()
    peerConnectionRef.current = null
    localStreamRef.current?.getTracks().forEach((track) => track.stop())
    localStreamRef.current = null
    remoteStreamRef.current?.getTracks().forEach((track) => track.stop())
    remoteStreamRef.current = null
    peerConnectionStateRef.current = 'closed'
    setQuality('unknown')
    updateCall(null)
  }, [updateCall])

  const emitSignal = useCallback((type, value) => {
    const current = callRef.current
    const socket = socketRef.current
    if (!current?.id || !socket?.connected) return
    socket.emit('call:signal', { callId: current.id, type, value })
  }, [])

  const updateSafetyCode = useCallback(async () => {
    const pc = peerConnectionRef.current
    if (!pc?.localDescription || !pc.remoteDescription) return
    const safetyCode = await createSafetyCode(pc.localDescription, pc.remoteDescription)
    if (safetyCode) updateCall((current) => current && ({ ...current, safetyCode }))
  }, [updateCall])

  const createPeerConnection = useCallback(async (callId, kind) => {
    if (peerConnectionRef.current) return peerConnectionRef.current
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not support microphone or camera calling.')
    const token = tokenRef.current
    let iceServers = initialIceServers
    try {
      const response = await fetch(`${signalingUrl}/ice-config`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'omit',
      })
      if (!response.ok) throw new Error(`ICE configuration request failed (${response.status}).`)
      const config = await response.json()
      if (Array.isArray(config.iceServers) && config.iceServers.length) iceServers = config.iceServers
    } catch (error) {
      if (error instanceof TypeError) {
        notify('TURN configuration is unavailable; the call will try STUN and may not connect across restrictive networks.')
      } else {
        notify(`Could not load relay configuration: ${error.message}`)
      }
    }

    const current = callRef.current
    if (!current || current.id !== callId) throw new Error('The call ended before media could be connected.')
    const media = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: kind === 'video' ? { facingMode: { ideal: 'user' } } : false,
    })
    if (callRef.current?.id !== callId) {
      media.getTracks().forEach((track) => track.stop())
      throw new Error('The call ended before media could be connected.')
    }
    const pc = new RTCPeerConnection({ iceServers })
    peerConnectionRef.current = pc
    localStreamRef.current = media
    remoteStreamRef.current = new MediaStream()
    media.getTracks().forEach((track) => pc.addTrack(track, media))
    updateCall((active) => active && ({
      ...active,
      localStream: media,
      remoteStream: remoteStreamRef.current,
      localAudioEnabled: true,
      localVideoEnabled: kind === 'video',
    }))

    pc.ontrack = (event) => {
      const stream = event.streams[0]
      if (stream) {
        remoteStreamRef.current = stream
      } else if (remoteStreamRef.current && !remoteStreamRef.current.getTracks().some((track) => track.id === event.track.id)) {
        remoteStreamRef.current.addTrack(event.track)
      }
      updateCall((active) => active && ({ ...active, remoteStream: remoteStreamRef.current }))
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) emitSignal('ice', event.candidate.toJSON())
    }
    pc.onconnectionstatechange = () => {
      peerConnectionStateRef.current = pc.connectionState
      if (pc.connectionState === 'connected') {
        window.clearTimeout(disconnectTimerRef.current)
        disconnectTimerRef.current = null
        restartingRef.current = false
        updateCall((active) => active && ({
          ...active,
          status: 'connected',
          connectedAt: active.connectedAt || Date.now(),
        }))
      } else if (pc.connectionState === 'disconnected') {
        updateCall((active) => active && ({ ...active, status: 'reconnecting' }))
        window.clearTimeout(disconnectTimerRef.current)
        disconnectTimerRef.current = window.setTimeout(() => {
          if (peerConnectionStateRef.current === 'disconnected') void restartIceRef.current?.()
        }, 5000)
      } else if (pc.connectionState === 'failed') {
        void restartIceRef.current?.()
      }
    }
    return pc
  }, [emitSignal, notify, updateCall])

  const restartIce = useCallback(async () => {
    const pc = peerConnectionRef.current
    const active = callRef.current
    if (!pc || !active || restartingRef.current) return
    if (active.direction !== 'outgoing') return
    restartingRef.current = true
    try {
      pc.restartIce()
      const offer = await pc.createOffer({ iceRestart: true })
      await pc.setLocalDescription(offer)
      emitSignal('offer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp })
    } catch (error) {
      notify(`Could not recover the call connection: ${error.message}`)
    }
    window.clearTimeout(disconnectTimerRef.current)
    disconnectTimerRef.current = window.setTimeout(() => {
      if (peerConnectionStateRef.current !== 'connected') {
        socketRef.current?.emit('call:end', { callId: active.id, reason: 'network-failed' })
        notify(callStatusMessage('network-failed'))
        cleanupCall()
      }
    }, 15000)
  }, [cleanupCall, emitSignal, notify])
  restartIceRef.current = restartIce

  useEffect(() => {
    if (!session?.user?.id || !session.access_token || !signalingUrl || !supabase) return undefined
    const socket = io(signalingUrl, {
      autoConnect: false,
      auth: { token: session.access_token },
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelayMax: 5000,
      withCredentials: false,
    })
    socketRef.current = socket

    socket.on('connect', () => setSignalingConnected(true))
    socket.on('connect_error', (error) => {
      setSignalingConnected(false)
      notify(`Call signaling unavailable: ${error.message}`)
    })
    socket.on('disconnect', (reason) => {
      setSignalingConnected(false)
      if (pendingInviteRef.current?.timer) window.clearTimeout(pendingInviteRef.current.timer)
      pendingInviteRef.current = null
      if (callRef.current && reason !== 'io client disconnect') {
        notify('Call signaling disconnected. The call has ended.')
        cleanupCall()
      }
    })
    socket.on('call:incoming', ({ callId, fromUserId, kind }) => {
      if (!callId || !fromUserId || !['audio', 'video'].includes(kind)) return
      const current = callRef.current
      if (current) {
        socket.emit('call:decline', { callId, reason: 'busy' })
        return
      }
      updateCall({
        id: callId,
        peer: resolvePeerRef.current(fromUserId) || { id: fromUserId, full_name: 'Pingr contact' },
        kind,
        direction: 'incoming',
        status: 'ringing',
        localAudioEnabled: true,
        localVideoEnabled: kind === 'video',
        remoteStream: null,
        localStream: null,
        safetyCode: '',
        safetyVerified: false,
        error: '',
      })
    })
    socket.on('call:ringing', ({ callId }) => {
      updateCall((current) => current?.id === callId ? { ...current, status: 'ringing' } : current)
    })
    socket.on('call:accepted', async ({ callId }) => {
      const active = callRef.current
      if (!active || active.id !== callId || active.direction !== 'outgoing') return
      updateCall((current) => current && ({ ...current, status: 'connecting' }))
      try {
        const pc = await createPeerConnection(callId, active.kind)
        if (callRef.current?.id !== callId) return
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        emitSignal('offer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp })
      } catch (error) {
        socket.emit('call:end', { callId, reason: 'media-error' })
        notify(error.message)
        cleanupCall()
      }
    })
    socket.on('call:signal', async ({ callId, type, value }) => {
      if (callRef.current?.id !== callId) return
      try {
        if (type === 'ice') {
          const pc = peerConnectionRef.current
          if (pc?.remoteDescription) await pc.addIceCandidate(value)
          else pendingCandidatesRef.current.push(value)
        } else if (type === 'offer' && value?.type === 'offer' && typeof value.sdp === 'string') {
          const pc = await createPeerConnection(callId, callRef.current.kind)
          await pc.setRemoteDescription(value)
          for (const candidate of pendingCandidatesRef.current.splice(0)) await pc.addIceCandidate(candidate)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          emitSignal('answer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp })
          await updateSafetyCode()
        } else if (type === 'answer' && value?.type === 'answer' && typeof value.sdp === 'string') {
          const pc = peerConnectionRef.current
          if (!pc) return
          await pc.setRemoteDescription(value)
          for (const candidate of pendingCandidatesRef.current.splice(0)) await pc.addIceCandidate(candidate)
          await updateSafetyCode()
        }
      } catch (error) {
        notify(`Could not complete the secure call negotiation: ${error.message}`)
        socket.emit('call:end', { callId, reason: 'network-failed' })
        cleanupCall()
      }
    })
    socket.on('call:declined', ({ callId, reason }) => {
      if (callRef.current?.id !== callId) return
      notify(callStatusMessage(reason || 'declined'))
      cleanupCall()
    })
    socket.on('call:missed', ({ callId }) => {
      if (callRef.current?.id !== callId) return
      notify(callStatusMessage('missed'))
      cleanupCall()
    })
    socket.on('call:ended', ({ callId, reason }) => {
      if (callRef.current?.id !== callId) return
      if (reason && reason !== 'ended' && reason !== 'cancelled') notify(callStatusMessage(reason) || 'The call ended.')
      cleanupCall()
    })
    socket.on('call:error', ({ code, message }) => {
      const current = callRef.current
      if (current) cleanupCall()
      notify(message || callStatusMessage(code) || 'The call could not be started.')
    })
    socket.connect()

    return () => {
      if (callRef.current) socket.emit('call:end', { callId: callRef.current.id, reason: 'disconnected' })
      if (pendingInviteRef.current?.timer) window.clearTimeout(pendingInviteRef.current.timer)
      pendingInviteRef.current = null
      setSignalingConnected(false)
      cleanupCall()
      socket.removeAllListeners()
      socket.disconnect()
      if (socketRef.current === socket) socketRef.current = null
    }
  }, [session?.user?.id, supabase, notify, updateCall, cleanupCall, createPeerConnection, emitSignal, updateSafetyCode])

  useEffect(() => {
    const socket = socketRef.current
    if (!socket || !session?.access_token || socket.auth?.token === session.access_token) return
    socket.auth = { token: session.access_token }
    if (socket.connected) socket.emit('auth:update', { token: session.access_token })
  }, [session?.access_token])

  const startCall = useCallback((peer, kind) => {
    if (!signalingUrl || !socketRef.current?.connected) {
      notify('Calling is not configured or signaling is offline. Check the call service connection.')
      return
    }
    if (!peer?.id || !['audio', 'video'].includes(kind)) return
    if (callRef.current || pendingInviteRef.current) {
      notify('Finish the current call before starting another.')
      return
    }
    const pendingInvite = { cancelled: false, timer: null }
    pendingInviteRef.current = pendingInvite
    pendingInvite.timer = window.setTimeout(() => {
      if (pendingInviteRef.current !== pendingInvite) return
      pendingInviteRef.current = null
      if (!pendingInvite.cancelled) {
        notify('The call invitation timed out before the signaling service responded.')
        cleanupCall()
      }
    }, 10_000)
    updateCall({
      id: '',
      peer,
      kind,
      direction: 'outgoing',
      status: 'calling',
      localAudioEnabled: true,
      localVideoEnabled: kind === 'video',
      remoteStream: null,
      localStream: null,
      safetyCode: '',
      safetyVerified: false,
      error: '',
    })
    socketRef.current.emit('call:invite', { toUserId: peer.id, kind }, (result) => {
      if (pendingInviteRef.current !== pendingInvite) return
      window.clearTimeout(pendingInvite.timer)
      pendingInviteRef.current = null
      if (!result?.ok) {
        if (pendingInvite.cancelled) return
        const status = result?.code || 'unavailable'
        if (status === 'busy') notify(callStatusMessage('busy'))
        else if (status === 'unavailable') notify(callStatusMessage('unavailable'))
        else notify(result?.message || 'The call could not be started.')
        cleanupCall()
        return
      }
      if (pendingInvite.cancelled) {
        socketRef.current?.emit('call:end', { callId: result.callId, reason: 'cancelled' })
        return
      }
      updateCall((current) => current && ({ ...current, id: result.callId }))
    })
  }, [cleanupCall, notify, updateCall])

  const acceptCall = useCallback(async () => {
    const current = callRef.current
    const socket = socketRef.current
    if (!current || current.direction !== 'incoming' || !socket?.connected) return
    updateCall((active) => active && ({ ...active, status: 'connecting', error: '' }))
    try {
      await createPeerConnection(current.id, current.kind)
      if (callRef.current?.id !== current.id) return
      socket.emit('call:accept', { callId: current.id }, (result) => {
        if (result?.ok) return
        notify(result?.message || 'This call is no longer available.')
        cleanupCall()
      })
    } catch (error) {
      socket.emit('call:decline', { callId: current.id, reason: 'media-error' })
      notify(error.message)
      cleanupCall()
    }
  }, [createPeerConnection, cleanupCall, notify, updateCall])

  const declineCall = useCallback(() => {
    const current = callRef.current
    if (current?.id) socketRef.current?.emit('call:decline', { callId: current.id, reason: 'declined' })
    cleanupCall()
  }, [cleanupCall])

  const endCall = useCallback(() => {
    const current = callRef.current
    if (current?.direction === 'outgoing' && !current.id && pendingInviteRef.current) {
      pendingInviteRef.current.cancelled = true
    }
    if (current?.id) socketRef.current?.emit('call:end', { callId: current.id, reason: 'ended' })
    cleanupCall()
  }, [cleanupCall])

  const toggleMicrophone = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0]
    if (!track) return
    track.enabled = !track.enabled
    updateCall((current) => current && ({ ...current, localAudioEnabled: track.enabled }))
  }, [updateCall])

  const toggleCamera = useCallback(() => {
    const track = localStreamRef.current?.getVideoTracks()[0]
    if (!track) return
    track.enabled = !track.enabled
    updateCall((current) => current && ({ ...current, localVideoEnabled: track.enabled }))
  }, [updateCall])

  const switchCamera = useCallback(async () => {
    const pc = peerConnectionRef.current
    const currentTrack = localStreamRef.current?.getVideoTracks()[0]
    if (!pc || !currentTrack || !navigator.mediaDevices?.getUserMedia) return
    const facingMode = currentTrack.getSettings().facingMode === 'environment' ? 'user' : 'environment'
    let replacementStream
    try {
      const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput')
      const currentDeviceId = currentTrack.getSettings().deviceId
      const currentIndex = cameras.findIndex((device) => device.deviceId === currentDeviceId)
      const nextCamera = cameras.length > 1
        ? cameras[(currentIndex + 1 + cameras.length) % cameras.length]
        : null
      const video = nextCamera
        ? { deviceId: { exact: nextCamera.deviceId } }
        : { facingMode: { ideal: facingMode } }
      replacementStream = await navigator.mediaDevices.getUserMedia({ video, audio: false })
      const newTrack = replacementStream.getVideoTracks()[0]
      const sender = pc.getSenders().find((item) => item.track?.kind === 'video')
      if (!newTrack || !sender) throw new Error('This device could not switch cameras.')
      await sender.replaceTrack(newTrack)
      const stream = localStreamRef.current
      stream.removeTrack(currentTrack)
      stream.addTrack(newTrack)
      currentTrack.stop()
      updateCall((active) => active && ({ ...active, localStream: new MediaStream(stream.getTracks()) }))
    } catch (error) {
      replacementStream?.getTracks().forEach((track) => track.stop())
      notify(`Could not switch camera: ${error.message}`)
    }
  }, [notify, updateCall])

  const confirmSafetyCode = useCallback(() => {
    if (!callRef.current?.safetyCode) return
    updateCall((current) => current && ({ ...current, safetyVerified: true }))
  }, [updateCall])

  useEffect(() => {
    if (call?.status !== 'connected' || !peerConnectionRef.current) return undefined
    let active = true
    const timer = window.setInterval(async () => {
      const pc = peerConnectionRef.current
      if (!active || !pc) return
      try {
        const stats = await pc.getStats()
        let pair
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && (report.selected || (report.nominated && report.state === 'succeeded'))) pair = report
        })
        const rtt = pair?.currentRoundTripTime
        setQuality(typeof rtt !== 'number' ? 'unknown' : rtt < 0.15 ? 'good' : rtt < 0.4 ? 'fair' : 'poor')
      } catch {
        setQuality('unknown')
      }
    }, 3000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [call?.status])

  return {
    call,
    quality,
    enabled: Boolean(signalingUrl && session?.user?.id && session?.access_token && signalingConnected),
    startCall,
    acceptCall,
    declineCall,
    endCall,
    toggleMicrophone,
    toggleCamera,
    switchCamera,
    confirmSafetyCode,
  }
}
