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
  if (!projectUrl || !anonKey || !serviceKey) {
    return Response.json({ error: 'Username sign-in is not configured.' }, { status: 500, headers: corsHeaders })
  }

  let username: string
  let password: string
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object') throw new Error('Invalid request')
    username = typeof body.username === 'string' ? body.username.replace(/^@/, '').trim().toLowerCase() : ''
    password = typeof body.password === 'string' ? body.password : ''
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400, headers: corsHeaders })
  }
  if (!/^[a-z0-9_]{3,24}$/.test(username) || password.length < 8 || password.length > 128) {
    return Response.json({ error: 'Invalid username or password.' }, { status: 400, headers: corsHeaders })
  }

  const admin = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: alias, error: aliasError } = await admin.from('login_aliases').select('email').eq('username', username).maybeSingle()
  if (aliasError) {
    console.error('Username lookup failed:', aliasError.message)
    return Response.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 500, headers: corsHeaders })
  }
  if (!alias?.email) return Response.json({ error: 'Invalid username or password.' }, { status: 401, headers: corsHeaders })

  const auth = createClient(projectUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await auth.auth.signInWithPassword({ email: alias.email, password })
  if (error || !data.session) return Response.json({ error: 'Invalid username or password.' }, { status: 401, headers: corsHeaders })
  return Response.json({
    session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token },
  }, { headers: corsHeaders })
})
