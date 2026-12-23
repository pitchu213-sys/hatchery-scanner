import { NextResponse } from 'next/server'
import { lotIdPattern } from '@/lib/lot-qr'
import { supabaseAdmin as db } from '@/lib/supabase-admin'

export const scannerError = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

export async function getScannerActor(req: Request) {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]?.trim()
  if (!token) return { error: scannerError('Connectez-vous à Hatchery.', 401) }
  const { data: { user }, error } = await db.auth.getUser(token)
  if (error || !user) return { error: scannerError('Reconnectez-vous à Hatchery.', 401) }

  const profile = await db.from('profiles').select('role, hatchery_id').eq('user_id', user.id).maybeSingle()
  if (profile.error) throw profile.error
  if (!profile.data || (profile.data.role !== 'super_admin' && profile.data.role !== 'hatchery_head')) {
    return { error: scannerError('Accès interdit à ce couvoir.', 403) }
  }
  if (typeof profile.data.hatchery_id !== 'string' || !lotIdPattern.test(profile.data.hatchery_id)) {
    return { error: scannerError('Aucun couvoir autorisé n’est associé à ce compte.', 403) }
  }

  return {
    actor: user.id,
    hatcheryId: profile.data.hatchery_id,
    isSuperAdmin: profile.data.role === 'super_admin',
  }
}
