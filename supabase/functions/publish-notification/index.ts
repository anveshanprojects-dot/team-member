import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders })
  }

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('Authorization')
  if (!projectUrl || !anonKey || !serviceKey) {
    return Response.json({ error: 'Notification publishing is not configured.' }, { status: 500, headers: corsHeaders })
  }
  if (!authorization?.startsWith('Bearer ')) {
    return Response.json({ error: 'Sign in is required.' }, { status: 401, headers: corsHeaders })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400, headers: corsHeaders })
  }
  const eventId = body.event_id
  const type = typeof body.type === 'string' ? body.type : ''
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (typeof eventId !== 'string' || !uuidPattern.test(eventId) ||
    !['group_announcement', 'account', 'system'].includes(type) ||
    !title || title.length > 120 || !text || text.length > 500) {
    return Response.json({ error: 'Invalid notification details.' }, { status: 400, headers: corsHeaders })
  }

  const userClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error: userError } = await userClient.auth.getUser()
  if (userError || !user) {
    return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401, headers: corsHeaders })
  }

  const admin = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  let targetUsers: string[] = []
  let conversationId: string | null = null

  if (type === 'group_announcement') {
    if (typeof body.conversation_id !== 'string' || !uuidPattern.test(body.conversation_id)) {
      return Response.json({ error: 'A valid group is required.' }, { status: 400, headers: corsHeaders })
    }
    conversationId = body.conversation_id
    const [{ data: conversation, error: conversationError }, { data: membership, error: membershipError }] = await Promise.all([
      admin.from('conversations').select('id,is_group').eq('id', conversationId).maybeSingle(),
      admin.from('conversation_members').select('role').eq('conversation_id', conversationId).eq('user_id', user.id).maybeSingle(),
    ])
    if (conversationError || membershipError) {
      console.error('Group announcement authorization lookup failed:', conversationError?.message || membershipError?.message)
      return Response.json({ error: 'Could not verify group permissions.' }, { status: 500, headers: corsHeaders })
    }
    if (!conversation?.is_group || !membership || membership.role !== 'admin') {
      return Response.json({ error: 'Only group admins can announce to their group.' }, { status: 403, headers: corsHeaders })
    }
    const { data: members, error: membersError } = await admin.from('conversation_members')
      .select('user_id').eq('conversation_id', conversationId).neq('user_id', user.id)
    if (membersError) {
      console.error('Group announcement recipient lookup failed:', membersError.message)
      return Response.json({ error: 'Could not load group members.' }, { status: 500, headers: corsHeaders })
    }
    targetUsers = (members || []).map((member) => member.user_id)
  } else {
    if (user.app_metadata?.platform_role !== 'admin') {
      return Response.json({ error: 'Platform admin permission is required.' }, { status: 403, headers: corsHeaders })
    }
    if (typeof body.user_id !== 'string' || !uuidPattern.test(body.user_id)) {
      return Response.json({ error: 'A valid recipient is required.' }, { status: 400, headers: corsHeaders })
    }
    const { data: profile, error: profileError } = await admin.from('profiles').select('id').eq('id', body.user_id).maybeSingle()
    if (profileError) {
      console.error('Notification recipient lookup failed:', profileError.message)
      return Response.json({ error: 'Could not verify the recipient.' }, { status: 500, headers: corsHeaders })
    }
    if (!profile) return Response.json({ error: 'Recipient not found.' }, { status: 404, headers: corsHeaders })
    targetUsers = [profile.id]
  }

  if (!targetUsers.length) return Response.json({ success: true, created: 0 }, { headers: corsHeaders })
  const { data: preferences, error: preferencesError } = await admin.from('notification_preferences')
    .select('user_id,group_notifications_enabled,dnd_enabled,dnd_until,muted_conversation_ids')
    .in('user_id', targetUsers)
  if (preferencesError) {
    console.error('Notification preference lookup failed:', preferencesError.message)
    return Response.json({ error: 'Could not load notification preferences.' }, { status: 500, headers: corsHeaders })
  }

  const preferenceByUser = new Map((preferences || []).map((item) => [item.user_id, item]))
  const activeRecipients = targetUsers.filter((userId) => {
    const preference = preferenceByUser.get(userId)
    if (type === 'group_announcement' && preference?.group_notifications_enabled === false) return false
    if (conversationId && preference?.muted_conversation_ids?.includes(conversationId)) return false
    return !preference?.dnd_enabled ||
      Boolean(preference.dnd_until && new Date(preference.dnd_until).getTime() <= Date.now())
  })

  let created = 0
  for (const recipientId of activeRecipients) {
    const data: Record<string, unknown> = { event_id: eventId }
    if (conversationId) {
      data.conversation_id = conversationId
      data.group = true
    }
    const { error } = await admin.from('notifications').insert({
      user_id: recipientId,
      actor_id: user.id,
      type,
      title,
      body: text,
      data,
    })
    if (error?.code === '23505') continue
    if (error) {
      console.error('Notification creation failed:', error.message)
      return Response.json({ error: 'Could not create notifications.' }, { status: 500, headers: corsHeaders })
    }
    created += 1
  }

  return Response.json({ success: true, created }, { headers: corsHeaders })
})
