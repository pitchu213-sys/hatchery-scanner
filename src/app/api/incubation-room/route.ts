import { NextResponse } from 'next/server'
import { getScannerActor, scannerError } from '@/lib/scanner-access'
import { supabaseAdmin as db } from '@/lib/supabase-admin'
import { lotIdPattern } from '@/lib/lot-qr'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    const { data, error } = await db.rpc('scanner_incubation_room', { p_hatchery: context.hatcheryId })
    if (error) throw error
    return NextResponse.json({ ...data, canEdit: context.isSuperAdmin })
  } catch (error) {
    console.error('Incubation room lookup failed', error)
    return scannerError('Impossible de charger la salle. Réessayez.', 500)
  }
}

export async function PUT(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    if (!context.isSuperAdmin) return scannerError('Vous ne pouvez pas modifier ce plan.', 403)
    const { columns, rows, revision, tiles } = await req.json()
    if (![columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 20)
      || !Number.isSafeInteger(revision) || revision < 0 || revision >= 2147483647
      || !Array.isArray(tiles) || tiles.length > columns * rows
      || !tiles.every(t => t && Number.isInteger(t.x) && t.x >= 1 && t.x <= columns
        && Number.isInteger(t.y) && t.y >= 1 && t.y <= rows
        && (t.kind === 'incubator' ? typeof t.machine_id === 'string' && lotIdPattern.test(t.machine_id)
          : ['aisle', 'door'].includes(t.kind) && t.machine_id == null))) {
      return scannerError('Le plan contient des dimensions ou emplacements invalides.', 400)
    }
    const { data, error } = await db.rpc('scanner_save_incubation_room', {
      p_hatchery: context.hatcheryId, p_actor: context.actor, p_revision: revision,
      p_columns: columns, p_rows: rows,
      p_tiles: tiles.map(({x, y, kind, machine_id}) => ({ x, y, kind, machine_id })),
    })
    if (error?.code === '40001') return scannerError(error.message, 409)
    if (error?.code === '42501') return scannerError(error.message, 403)
    if (error?.code === 'P0001') return scannerError(error.message, 400)
    if (error) throw error
    return NextResponse.json({ revision: data })
  } catch (error) {
    console.error('Incubation room layout update failed', error)
    return scannerError('Impossible d’enregistrer le plan. Réessayez.', 500)
  }
}
