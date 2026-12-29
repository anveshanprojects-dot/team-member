import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders })

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('Authorization')
  if (!projectUrl || !anonKey || !serviceKey) {
    return Response.json({ error: 'User management is not configured.' }, { status: 500, headers: corsHeaders })
  }
  if (!authorization?.startsWith('Bearer ')) {
    return Response.json({ error: 'Authentication is required.' }, { status: 401, headers: corsHeaders })
  }

  const callerClient = createClient(projectUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: { user }, error: authError } = await callerClient.auth.getUser()
  if (authError || !user) {
    return Response.json({ error: 'Your session is invalid or expired.' }, { status: 401, headers: corsHeaders })
  }
  const { data: isAdmin, error: roleError } = await callerClient.rpc('is_platform_admin')
  if (roleError) {
    console.error('Platform role lookup failed:', roleError.message)
    return Response.json({ error: 'Could not verify platform permissions.' }, { status: 500, headers: corsHeaders })
  }
  if (!isAdmin) {
    return Response.json({ error: 'Platform administrator permission is required.' }, { status: 403, headers: corsHeaders })
  }

  let userId: string
  let blocked: boolean
  try {
    const body = await request.json()
    userId = typeof body?.userId === 'string' ? body.userId : ''
    blocked = body?.blocked
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) ||
      typeof blocked !== 'boolean') throw new Error('Invalid request')
  } catch {
    return Response.json({ error: 'A valid user and block state are required.' }, { status: 400, headers: corsHeaders })
  }
  if (userId === user.id) {
    return Response.json({ error: 'You cannot block your own administrator account.' }, { status: 400, headers: corsHeaders })
  }

  const adminClient = createClient(projectUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: targetResult, error: targetError } = await adminClient.auth.admin.getUserById(userId)
  if (targetError || !targetResult.user) {
    return Response.json({ error: 'The account could not be found.' }, { status: 404, headers: corsHeaders })
  }
  if (blocked && targetResult.user.app_metadata?.platform_role === 'admin') {
    return Response.json({ error: 'Platform administrator accounts cannot be blocked here.' }, { status: 400, headers: corsHeaders })
  }
  const { error: updateError } = await adminClient.auth.admin.updateUserById(userId, {
    ban_duration: blocked ? '876000h' : 'none',
  })
  if (updateError) {
    console.error('Platform user status update failed:', updateError.message)
    return Response.json({ error: 'The account status could not be updated.' }, { status: 500, headers: corsHeaders })
  }
  return Response.json({ ok: true }, { headers: corsHeaders })
})
