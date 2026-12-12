import { NextResponse } from 'next/server'
import { supabaseAdmin as db } from '@/lib/supabase-admin'

export const scannerHatcheryId = '11111111-1111-1111-1111-111111111111'
export const scannerError = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function getScannerActor(req: Request) {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]
  if (!token) return { error: scannerError('Connectez-vous à Hatchery.', 401) }
  const { data: { user }, error } = await db.auth.getUser(token)
  if (error || !user) return { error: scannerError('Reconnectez-vous à Hatchery.', 401) }

  const profile = await db.from('profiles').select('role, hatchery_id').eq('user_id', user.id).maybeSingle()
  if (profile.error) throw profile.error
  if (!profile.data || (profile.data.role !== 'super_admin'
    && (profile.data.role !== 'hatchery_head' || !profile.data.hatchery_id))) {
    return { error: scannerError('Accès interdit à ce couvoir.', 403) }
  }

  return {
    actor: user.id,
    hatcheryId: (profile.data.hatchery_id ?? scannerHatcheryId) as string,
    isSuperAdmin: profile.data.role === 'super_admin',
  }
}
