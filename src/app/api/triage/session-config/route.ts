import { NextResponse } from 'next/server'
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

function isPublicKey(key: string) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true
  const parts = key.split('.')
  if (parts.length !== 3) return false
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon'
  } catch {
    return false
  }
}

export function GET() {
  const headers = { 'Cache-Control': 'no-store' }
  if (!isPublicKey(SUPABASE_ANON_KEY)) {
    return NextResponse.json({ error: 'Connexion Hatchery indisponible. Réessayez.' }, { status: 503, headers })
  }

  return NextResponse.json({ url: SUPABASE_URL, publicKey: SUPABASE_ANON_KEY }, { headers })
}
