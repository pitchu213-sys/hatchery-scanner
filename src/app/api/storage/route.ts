import { NextResponse } from 'next/server'
import { supabaseAdmin as db } from '@/lib/supabase'
import { getScannerActor, scannerError } from '@/lib/scanner-access'
import { lotIdPattern } from '@/lib/lot-qr'
import type { StorageSnapshot } from '@/lib/scanner-storage'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    const barcode = new URL(req.url).searchParams.get('barcode')?.trim() ?? null
    if (barcode !== null && (!barcode || barcode.length > 120)) return scannerError('Code-barres invalide.', 400)

    const { data, error } = await db.rpc('scanner_read_storage', {
      p_hatchery_id: context.hatcheryId, p_barcode: barcode,
    })
    if (error) throw error
    const snapshot = data as StorageSnapshot
    if (!barcode) return NextResponse.json(snapshot)
    if (!snapshot.chariots.length) return scannerError('Aucun chariot en stock pour ce code-barres.', 404)

    const plans = await db.rpc('scanner_storage_plans', {
      p_hatchery_id: context.hatcheryId, p_load_id: snapshot.chariots[0].load_id,
    })
    if (plans.error) throw plans.error
    return NextResponse.json({ ...snapshot, plans: plans.data })
  } catch (error) {
    console.error('Scanner storage lookup failed', error)
    return scannerError('Impossible de charger le stockage. Réessayez.', 500)
  }
}

export async function POST(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    const { barcode, loadId, docId } = await req.json()
    if (typeof barcode !== 'string' || !barcode.trim() || barcode.length > 120
        || typeof loadId !== 'string' || !lotIdPattern.test(loadId)
        || typeof docId !== 'string' || !lotIdPattern.test(docId)) {
      return scannerError('Confirmation invalide.', 400)
    }

    const { data: load, error: loadError } = await db.from('scanner_chariot_loads')
      .select('id,scanner_chariots!inner(id)')
      .eq('id', loadId).eq('scanner_chariots.hatchery_id', context.hatcheryId)
      .eq('scanner_chariots.barcode', barcode.trim()).maybeSingle()
    if (loadError) throw loadError
    if (!load) return scannerError('Le code-barres ne correspond pas à ce chariot.', 404)

    const { error } = await db.rpc('scanner_confirm_incubation', {
      p_hatchery_id: context.hatcheryId, p_load_id: loadId,
      p_doc_id: docId, p_actor: context.actor,
    })
    if (error?.code === 'P0001' || error?.code === '23505') {
      return scannerError(error.code === 'P0001' ? error.message : 'Ce chariot a déjà été confirmé pour ce bon.', 409)
    }
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Scanner incubation confirmation failed', error)
    return scannerError('Impossible de confirmer la mise en incubation. Réessayez.', 500)
  }
}
