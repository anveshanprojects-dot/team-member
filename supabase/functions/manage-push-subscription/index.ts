import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}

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
    return Response.json({ error: 'Push subscriptions are not configured.' }, { status: 500, headers: corsHeaders })
  }
  if (!authorization?.startsWith('Bearer ')) {
    return Response.json({ error: 'Sign in is required.' }, { status: 401, headers: corsHeaders })
  }

  let action: unknown
  let token: unknown
  let deviceName: unknown
  let subscriptionId: unknown
  try {
    const body = await request.json()
    action = body?.action
    token = body?.token
    deviceName = body?.device_name
    subscriptionId = body?.subscription_id
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400, headers: corsHeaders })
  }
  const validToken = typeof token === 'string' && token.length >= 50 &&
    token.length <= 4096 && /^[\x21-\x7E]+$/.test(token)
  const tokenValue = typeof token === 'string' ? token : ''
  const subscriptionIdValue = typeof subscriptionId === 'string' ? subscriptionId : ''
  const normalizedDeviceName = typeof deviceName === 'string'
    ? deviceName.trim()
    : 'Browser device'
  if (!['register', 'remove', 'list', 'remove_device', 'remove_all'].includes(String(action)) ||
    ((action === 'register' || action === 'remove') && !validToken) ||
    (action === 'list' && token !== undefined && !validToken) ||
    (action === 'remove_device' &&
      (typeof subscriptionId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subscriptionId))) ||
    (action === 'register' && (
      normalizedDeviceName.length > 80 ||
      (typeof deviceName === 'string' && /[\u0000-\u001f\u007f]/.test(deviceName))
    ))) {
    return Response.json({ error: 'Invalid push subscription.' }, { status: 400, headers: corsHeaders })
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
  if (action === 'list') {
    const { data, error } = await admin.from('push_subscriptions')
      .select('id,token,device_name,created_at,updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
    if (error) {
      console.error('Push subscription lookup failed:', error.message)
      return Response.json({ error: 'Could not load registered devices.' }, { status: 500, headers: corsHeaders })
    }
    const currentDevice = validToken ? data?.find((device) => device.token === tokenValue) : null
    return Response.json({
      success: true,
      devices: (data || []).map(({ token: _token, ...device }) => device),
      current_device_id: currentDevice?.id || null,
    }, { headers: corsHeaders })
  }

  if (action === 'remove_device') {
    const { data, error } = await admin.from('push_subscriptions').delete()
      .eq('user_id', user.id).eq('id', subscriptionIdValue).select('id')
    if (error) {
      console.error('Push subscription removal failed:', error.message)
      return Response.json({ error: 'Could not remove this registered device.' }, { status: 500, headers: corsHeaders })
    }
    if (!data?.length) {
      return Response.json({ error: 'This registered device was not found.' }, { status: 404, headers: corsHeaders })
    }
    const { count } = await admin.from('push_subscriptions')
      .select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    return Response.json({ success: true, remaining_count: count ?? 0 }, { headers: corsHeaders })
  }

  if (action === 'remove_all') {
    const { error } = await admin.from('push_subscriptions').delete().eq('user_id', user.id)
    if (error) {
      console.error('Push subscription bulk removal failed:', error.message)
      return Response.json({ error: 'Could not remove registered devices.' }, { status: 500, headers: corsHeaders })
    }
    return Response.json({ success: true, remaining_count: 0 }, { headers: corsHeaders })
  }

  const result = action === 'register'
    ? await admin.from('push_subscriptions').upsert({
      user_id: user.id,
      token: tokenValue,
      device_name: normalizedDeviceName || 'Browser device',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'token' })
    : await admin.from('push_subscriptions').delete().eq('user_id', user.id).eq('token', tokenValue)

  if (result.error) {
    console.error('Push subscription update failed:', result.error.message)
    return Response.json({ error: 'Could not update this browser subscription.' }, { status: 500, headers: corsHeaders })
  }
  const { count } = await admin.from('push_subscriptions')
    .select('id', { count: 'exact', head: true }).eq('user_id', user.id)
  return Response.json({ success: true, remaining_count: count ?? 0 }, { headers: corsHeaders })
})
