import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_URL } from './supabase'

let client: SupabaseClient | undefined

export const supabaseAdmin = {
  get auth() {
    return getAdminClient().auth
  },
  from(table: string) {
    return getAdminClient().from(table)
  },
  rpc(name: string, args: Record<string, unknown>) {
    return getAdminClient().rpc(name, args)
  },
}

function getAdminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required on the server.')
  client ??= createClient(SUPABASE_URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  return client
}
