import test from 'node:test'
import assert from 'node:assert/strict'
import { createCallServer, createTurnCredentials, isUuid, normalizeDeclineReason, normalizeSupabaseConfig, validateSignalPayload } from './server.js'
import { createSafetyCode } from '../src/calling/safetyCode.js'

const userId = 'c8c0f375-2faf-4c80-aeb3-9ebaa8c888a8'
const callId = '47d951b9-7e61-4d01-a7bd-ff4ad82e78cb'

test('validates UUIDs for authenticated call participants', () => {
  assert.equal(isUuid(userId), true)
  assert.equal(isUuid('not-a-user'), false)
  assert.equal(isUuid(''), false)
})

test('preserves the busy status when an incoming call is declined automatically', () => {
  assert.equal(normalizeDeclineReason('busy'), 'busy')
  assert.equal(normalizeDeclineReason('media-error'), 'unavailable')
  assert.equal(normalizeDeclineReason('declined'), 'declined')
  assert.equal(normalizeDeclineReason('unexpected'), 'declined')
})

test('trims whitespace from Supabase server configuration values', () => {
  assert.deepEqual(normalizeSupabaseConfig({
    SUPABASE_URL: ' https://project.supabase.co\n',
    SUPABASE_ANON_KEY: '\npublic-key ',
    SUPABASE_SERVICE_ROLE_KEY: ' service-key\n',
  }), {
    url: 'https://project.supabase.co',
    anonKey: 'public-key',
    serviceRoleKey: 'service-key',
  })
})

test('creates an expiring coturn credential bound to the authenticated user', () => {
  const now = 1_800_000_000_000
  const credential = createTurnCredentials(userId, 'a'.repeat(32), 600, now)
  assert.equal(credential.username, `${Math.floor(now / 1000) + 600}:${userId}`)
  assert.ok(credential.credential.length > 20)
  assert.equal(createTurnCredentials(userId, 'a'.repeat(32), undefined, now).username, `${Math.floor(now / 1000) + 10_800}:${userId}`)
  assert.throws(() => createTurnCredentials(userId, 'short', 600, now))
})

test('computes the same out-of-band safety code from both peers DTLS fingerprints', async () => {
  const caller = { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n' }
  const callee = { type: 'answer', sdp: 'v=0\r\na=fingerprint:sha-256 CC:DD\r\n' }
  const callerCode = await createSafetyCode(caller, callee)
  const calleeCode = await createSafetyCode(callee, caller)
  assert.match(callerCode, /^[0-9A-F]{4}(?: [0-9A-F]{4}){4}$/)
  assert.equal(callerCode, calleeCode)
  assert.notEqual(callerCode, await createSafetyCode(caller, { ...callee, sdp: 'a=fingerprint:sha-256 EE:FF' }))
})

test('accepts only bounded descriptions and ICE candidates for a valid call', () => {
  assert.equal(validateSignalPayload({
    callId,
    type: 'offer',
    value: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n' },
  }), true)
  assert.equal(validateSignalPayload({
    callId,
    type: 'ice',
    value: { candidate: 'candidate:1 1 UDP 1 192.0.2.1 5000 typ host' },
  }), true)
  assert.equal(validateSignalPayload({ callId: 'invalid', type: 'offer', value: { type: 'offer', sdp: 'v=0' } }), false)
  assert.equal(validateSignalPayload({ callId, type: 'answer', value: { type: 'offer', sdp: 'v=0' } }), false)
  assert.equal(validateSignalPayload({ callId, type: 'ice', value: { candidate: 'x'.repeat(4097) } }), false)
})

test('exposes health and protects ICE configuration from unauthenticated callers', async (context) => {
  const { httpServer, io } = createCallServer({
    env: {
      NODE_ENV: 'development',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'public-anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-key',
    },
  })
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  context.after(() => new Promise((resolve) => io.close(resolve)))
  const address = httpServer.address()
  const root = `http://127.0.0.1:${address.port}`
  const health = await fetch(`${root}/healthz`)
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { ok: true })
  const iceConfig = await fetch(`${root}/ice-config`)
  assert.equal(iceConfig.status, 401)
})

