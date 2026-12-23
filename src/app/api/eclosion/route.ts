import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { lotIdPattern } from '@/lib/lot-qr'
import { getScannerActor, scannerError } from '@/lib/scanner-access'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error

    const body = await req.json()
    const { lotsData, eclosionDate } = body

    if (!lotsData || !Array.isArray(lotsData) || lotsData.length === 0) {
      return scannerError('Données lots requises', 400)
    }

    const validLots = lotsData.filter(
      (lot): lot is Record<string, unknown> & { lotId: string } =>
        Boolean(lot && typeof lot === 'object' && typeof lot.lotId === 'string' && lotIdPattern.test(lot.lotId))
    )
    if (validLots.length !== lotsData.length) {
      return scannerError('Identifiant de lot invalide.', 400)
    }

    const uniqueLotIds = Array.from(new Set(validLots.map(lot => lot.lotId)))
    const { data: authorizedLots, error: lookupError } = await supabaseAdmin
      .from('lots')
      .select('id, hatchery_id')
      .in('id', uniqueLotIds)
      .eq('hatchery_id', context.hatcheryId)

    if (lookupError) throw lookupError
    if ((authorizedLots?.length ?? 0) !== uniqueLotIds.length) {
      return scannerError('Un ou plusieurs lots sont introuvables ou non autorisés pour ce couvoir.', 403)
    }

    const dateValue = typeof eclosionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(eclosionDate)
      ? eclosionDate
      : new Date().toISOString().split('T')[0]

    const payloads = validLots.map(lot => ({
      lot_id: lot.lotId,
      eclosion_date: dateValue,
      chicks_hatched: Number(lot.poussins1erChoix) || 0,
      dead_in_shell: Number(lot.mortsEnCoquille) || 0,
      pipped: Number(lot.bechesNonEclos) || 0,
      contaminated: Number(lot.poussins2emeChoix) || 0,
      entered_by: context.actor,
      created_at: new Date().toISOString(),
    }))

    const { data, error } = await supabaseAdmin
      .from('eclosions')
      .insert(payloads)
      .select('id')

    if (error) throw error

    return NextResponse.json(
      { success: true, count: data?.length ?? 0 },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err: any) {
    console.error('API /api/eclosion error:', err)
    return scannerError(err.message || "Erreur lors de l'enregistrement de l'éclosion", 500)
  }
}
