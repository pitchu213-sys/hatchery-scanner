import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getScannerActor, scannerError } from '@/lib/scanner-access'

export const dynamic = 'force-dynamic'

async function loadOptionalHatcheryScoped(
  table: 'transporteurs' | 'responsables',
  orderBy: string,
  hatcheryId: string,
) {
  const scoped = await supabaseAdmin.from(table).select('*').eq('hatchery_id', hatcheryId).order(orderBy)
  if (!scoped.error) return scoped.data ?? []
  const missingHatcheryColumn =
    (scoped.error.code === '42703' || scoped.error.code === 'PGRST204') &&
    /hatchery_id/i.test(scoped.error.message || '')
  if (missingHatcheryColumn) {
    const globalRes = await supabaseAdmin.from(table).select('*').order(orderBy)
    if (globalRes.error) throw globalRes.error
    return globalRes.data ?? []
  }
  throw scoped.error
}

export async function GET(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error

    const [rotationsRes, transporteurs, responsables] = await Promise.all([
      supabaseAdmin.from('rotations').select('*').eq('hatchery_id', context.hatcheryId).order('code'),
      loadOptionalHatcheryScoped('transporteurs', 'code', context.hatcheryId),
      loadOptionalHatcheryScoped('responsables', 'nom', context.hatcheryId),
    ])

    if (rotationsRes.error) throw rotationsRes.error

    return NextResponse.json(
      {
        rotations: rotationsRes.data ?? [],
        transporteurs,
        responsables,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err: any) {
    console.error('Error fetching references:', err)
    return scannerError(err.message || 'Erreur lors du chargement des références', 500)
  }
}
