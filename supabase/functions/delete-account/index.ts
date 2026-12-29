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
    return Response.json({ error: 'Account deletion is not configured.' }, { status: 500, headers: corsHeaders })
  }
  if (!authorization?.startsWith('Bearer ')) {
    return Response.json({ error: 'Sign in is required.' }, { status: 401, headers: corsHeaders })
  }
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object') throw new Error('Invalid request')
    if (body.confirm !== true) return Response.json({ error: 'Explicit confirmation is required.' }, { status: 400, headers: corsHeaders })
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400, headers: corsHeaders })
  }

  const userClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error: userError } = await userClient.auth.getUser()
  if (userError || !user) return Response.json({ error: 'Your session has expired. Sign in again.' }, { status: 401, headers: corsHeaders })

  const admin = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await admin.auth.admin.deleteUser(user.id)
  if (error) {
    console.error('Account deletion failed:', error.message)
    return Response.json({ error: 'Your account could not be deleted. Please try again.' }, { status: 500, headers: corsHeaders })
  }
  return Response.json({ success: true }, { headers: corsHeaders })
})
