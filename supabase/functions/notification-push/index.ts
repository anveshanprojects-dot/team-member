import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type PushNotification = {
  id: string
  user_id: string
  type: string
  title: string
  body: string
  data: Record<string, unknown> | null
  push_attempts: number
  push_sent_at: string | null
}

type ServiceAccount = {
  client_email: string
  private_key: string
  project_id: string
}

const encoder = new TextEncoder()
let cachedAccessToken: { value: string; expiresAt: number } | null = null

function base64Url(value: string | Uint8Array) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function safeEqual(left: string, right: string) {
  let difference = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0)
  }
  return difference === 0
}

async function getAccessToken(account: ServiceAccount) {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.value
  }

  const issuedAt = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: issuedAt,
    exp: issuedAt + 3600,
  }))
  const unsignedToken = `${header}.${claim}`
  const pem = account.private_key.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
  const keyBytes = Uint8Array.from(atob(pem), (character) => character.charCodeAt(0))
  const key = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsignedToken))
  const assertion = `${unsignedToken}.${base64Url(new Uint8Array(signature))}`
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  const result = await response.json()
  if (!response.ok || typeof result.access_token !== 'string') {
    throw new Error(`Firebase authentication failed (${response.status}).`)
  }
  cachedAccessToken = {
    value: result.access_token,
    expiresAt: Date.now() + Number(result.expires_in || 3600) * 1000,
  }
  return cachedAccessToken.value
}

function getNotificationPath(notification: PushNotification) {
  const conversationId = notification.data?.conversation_id
  if (typeof conversationId === 'string' && /^[0-9a-f-]{36}$/i.test(conversationId)) {
    return `/?conversation=${encodeURIComponent(conversationId)}`
  }
  if (notification.type === 'friend_request' || notification.type === 'friend_acceptance') {
    return '/?activity=people'
  }
  return '/'
}

function isUnregisteredToken(responseBody: Record<string, unknown>) {
  const error = responseBody.error as { details?: Array<{ errorCode?: string }> } | undefined
  return error?.details?.some((detail) => detail.errorCode === 'UNREGISTERED') === true ||
    (error as { status?: string } | undefined)?.status === 'NOT_FOUND'
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 })
  const configuredSecret = Deno.env.get('NOTIFICATION_WEBHOOK_SECRET')
  const incomingSecret = request.headers.get('x-notification-webhook-secret') || ''
  if (!configuredSecret || !safeEqual(incomingSecret, configuredSecret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const rawAccount = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')
  if (!projectUrl || !serviceKey || !rawAccount) {
    console.error('Notification delivery is missing required server configuration.')
    return Response.json({ error: 'Notification delivery is not configured.' }, { status: 500 })
  }

  let notificationId: string
  try {
    const payload = await request.json()
    const candidate = payload?.record?.id
    if (typeof candidate !== 'string' || !/^[0-9a-f-]{36}$/i.test(candidate)) {
      return Response.json({ error: 'Invalid webhook event.' }, { status: 400 })
    }
    notificationId = candidate
  } catch {
    return Response.json({ error: 'Invalid webhook event.' }, { status: 400 })
  }

  const admin = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: claimed, error: claimError } = await admin.rpc('claim_notification_push', {
    target_notification: notificationId,
  })
  const notification = (claimed as PushNotification[] | null)?.[0]
  if (claimError) {
    console.error('Notification claim failed:', claimError.message)
    return Response.json({ error: 'Could not claim notification.' }, { status: 500 })
  }
  if (!notification) return Response.json({ success: true, skipped: true })

  const [{ data: preferences, error: preferenceError }, { data: subscriptions, error: subscriptionError }] = await Promise.all([
    admin.from('notification_preferences')
      .select('browser_push_enabled,message_notifications_enabled,group_notifications_enabled,show_preview,dnd_enabled,dnd_until,muted_conversation_ids')
      .eq('user_id', notification.user_id).maybeSingle(),
    admin.from('push_subscriptions').select('id,token').eq('user_id', notification.user_id),
  ])
  if (preferenceError || subscriptionError) {
    console.error('Notification delivery lookup failed:', preferenceError?.message || subscriptionError?.message)
    return Response.json({ error: 'Could not load notification delivery settings.' }, { status: 500 })
  }

  const data = notification.data || {}
  const conversationId = typeof data.conversation_id === 'string' ? data.conversation_id : null
  if (conversationId) {
    const { data: membership, error } = await admin.from('conversation_members')
      .select('user_id').eq('conversation_id', conversationId).eq('user_id', notification.user_id).maybeSingle()
    if (error) {
      console.error('Notification conversation check failed:', error.message)
      return Response.json({ error: 'Could not verify notification access.' }, { status: 500 })
    }
    if (!membership) {
      await admin.from('notifications').update({ push_lease_until: null }).eq('id', notification.id)
      return Response.json({ success: true, skipped: true })
    }
  }
  const mutedIds = preferences?.muted_conversation_ids || []
  const dndActive = preferences?.dnd_enabled &&
    (!preferences.dnd_until || new Date(preferences.dnd_until).getTime() > Date.now())
  const muted = conversationId && mutedIds.includes(conversationId)
  const isGroupActivity = data.group === true ||
    notification.type === 'group_invitation' || notification.type === 'group_announcement'
  const messageDisabled = notification.type === 'message' &&
    preferences?.message_notifications_enabled === false
  const groupDisabled = isGroupActivity && preferences?.group_notifications_enabled === false
  if (!preferences?.browser_push_enabled || messageDisabled || dndActive || muted || groupDisabled || !subscriptions?.length) {
    await admin.from('notifications').update({ push_lease_until: null }).eq('id', notification.id)
    return Response.json({ success: true, skipped: true })
  }

  let account: ServiceAccount
  try {
    account = JSON.parse(rawAccount)
    if (!account.client_email || !account.private_key || !account.project_id) throw new Error('Missing service account fields')
  } catch (error) {
    console.error('Firebase service account configuration is invalid:', error instanceof Error ? error.message : 'Invalid account')
    return Response.json({ error: 'Firebase delivery is not configured correctly.' }, { status: 500 })
  }

  let accessToken: string
  try {
    accessToken = await getAccessToken(account)
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Firebase authentication failed')
    await admin.from('notifications').update({ push_lease_until: null }).eq('id', notification.id)
    return Response.json({ error: 'Firebase authentication failed.' }, { status: 502 })
  }

  const path = getNotificationPath(notification)
  const siteUrl = (Deno.env.get('APP_SITE_URL') || 'https://shishirgtm.com.np').replace(/\/+$/, '')
  const title = preferences?.show_preview === false &&
    (notification.type === 'message' || notification.type === 'group_message')
    ? (data.group === true ? 'New group message' : 'New message')
    : notification.title
  const body = preferences?.show_preview === false &&
    (notification.type === 'message' || notification.type === 'group_message')
    ? 'Open Pingr to read your message.'
    : notification.body
  const messageData: Record<string, string> = {
    title: String(title || 'Pingr').slice(0, 120),
    body: String(body || 'You have a new update.').slice(0, 240),
    url: new URL(path, `${siteUrl}/`).toString(),
    notificationId: notification.id,
    type: notification.type,
  }
  if (conversationId) messageData['conversationId'] = conversationId

  const invalidSubscriptionIds: string[] = []
  let delivered = 0
  let finalError = ''
  for (const subscription of subscriptions) {
    let response: Response | null = null
    let responseBody: Record<string, unknown> = {}
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: subscription.token,
              data: messageData,
              webpush: { headers: { TTL: '86400' } },
            },
          }),
        })
        responseBody = await response.json().catch(() => ({}))
        if (response.ok || (response.status < 500 && response.status !== 429)) break
      } catch (error) {
        finalError = error instanceof Error ? error.message : 'Firebase request failed.'
      }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }

    if (response?.ok) delivered += 1
    else if (response && isUnregisteredToken(responseBody)) invalidSubscriptionIds.push(subscription.id)
    else finalError = `Firebase rejected a push request (${response?.status || 'network error'}).`
  }

  if (invalidSubscriptionIds.length) {
    const { error } = await admin.from('push_subscriptions').delete().in('id', invalidSubscriptionIds)
    if (error) console.error('Could not remove expired push subscriptions:', error.message)
  }

  const update = delivered
    ? { push_sent_at: new Date().toISOString(), push_lease_until: null }
    : { push_lease_until: null }
  const { error: updateError } = await admin.from('notifications').update(update).eq('id', notification.id)
  if (updateError) {
    console.error('Could not update push delivery status:', updateError.message)
    return Response.json({ error: 'Could not update delivery status.' }, { status: 500 })
  }
  if (!delivered && finalError) {
    console.error(finalError)
    return Response.json({ error: finalError }, { status: 502 })
  }
  return Response.json({ success: true, delivered })
})
