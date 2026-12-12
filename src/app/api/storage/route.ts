import { NextResponse } from 'next/server'
import { supabaseAdmin as db } from '@/lib/supabase-admin'
import { getScannerActor, scannerError } from '@/lib/scanner-access'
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

export function POST() {
  return scannerError('Scannez d’abord l’incubateur et choisissez un emplacement.', 409)
}
