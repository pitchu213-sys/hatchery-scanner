import { NextResponse } from 'next/server'
import { supabaseAdmin as db } from '@/lib/supabase-admin'
import { getScannerActor, scannerError } from '@/lib/scanner-access'
import { lotIdPattern } from '@/lib/lot-qr'

export const dynamic = 'force-dynamic'
const clean = (x: unknown) => typeof x === 'string' ? x.trim() : ''
const identifier = (x: string) => x.length > 0 && x.length <= 120
const integer = (x: number, max: number) => Number.isInteger(x) && x >= 1 && x <= max

async function state(hatchery: string, barcode: string) {
  const { data, error } = await db.rpc('scanner_incubator_state', { p_hatchery: hatchery, p_barcode: barcode })
  if (error) throw error
  return data
}

export async function GET(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    const barcode = clean(new URL(req.url).searchParams.get('barcode'))
    if (!identifier(barcode)) return scannerError('Code-barres invalide.', 400)
    const machine = await state(context.hatcheryId, barcode)
    if (machine) return NextResponse.json({ kind: 'incubator', ...machine })
    const cart = await db.from('scanner_chariots').select('id').eq('hatchery_id', context.hatcheryId)
      .eq('barcode', barcode).maybeSingle()
    if (cart.error) throw cart.error
    if (cart.data) return NextResponse.json({ kind: 'chariot' })
    const { data, error } = await db.rpc('scanner_incubator_machine_numbers', { p_hatchery: context.hatcheryId })
    if (error) throw error
    return NextResponse.json({ kind: 'unknown', numbers: data ?? [] })
  } catch (error) {
    console.error('Incubator lookup failed', error)
    return scannerError('Impossible de rechercher cet équipement.', 500)
  }
}

export async function POST(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error
    const body = await req.json()
    const barcode = clean(body.barcode)
    if (!identifier(barcode)) return scannerError('Code-barres invalide.', 400)
    const common = { p_hatchery: context.hatcheryId, p_barcode: barcode, p_actor: context.actor }

    if (body.action === 'register') {
      const number = clean(body.number)
      const machineType = clean(body.machineType)
      if (!identifier(number) || !identifier(machineType) || !integer(body.maxOac, 1000000)
        || !integer(body.slotCount, 128) || !['single', 'multi'].includes(body.loadingType)) {
        return scannerError('Vérifiez les caractéristiques de l’incubateur.', 400)
      }
      const { error } = await db.from('scanner_incubators').insert({
        hatchery_id: context.hatcheryId, barcode, number, machine_type: machineType,
        max_oac: body.maxOac, slot_count: body.slotCount, loading_type: body.loadingType,
      })
      if (error?.code === '23505') {
        const current = await state(context.hatcheryId, barcode)
        if (current?.machine?.number?.toLowerCase() === number.toLowerCase()) {
          return NextResponse.json({ kind: 'incubator', ...current })
        }
        return scannerError('Ce code-barres ou ce numéro est déjà associé.', 409)
      }
      if (error?.code === 'P0001') return scannerError(error.message, 409)
      if (error) throw error
    } else if (body.action === 'load') {
      const cartBarcode = clean(body.cartBarcode)
      if (!identifier(cartBarcode) || !lotIdPattern.test(clean(body.docId)) || !/^([A-Z]{1,2})[1-9][0-9]{0,2}$/.test(clean(body.slot))) {
        return scannerError('Vérifiez le chariot, le bon et son emplacement.', 400)
      }
      const { error } = await db.rpc('scanner_incubator_load', {
        ...common, p_cart_barcode: cartBarcode, p_doc: body.docId, p_slot: clean(body.slot),
      })
      if (error?.code === '23505' || error?.code === 'P0001') return scannerError(
        error.code === '23505' ? 'Cet emplacement ou chariot est déjà affecté.' : error.message, 409)
      if (error) throw error
    } else {
      const cycleAction = ['start','transfer','finish'].includes(body.action)
      if ((cycleAction && !lotIdPattern.test(clean(body.cycleId)))
        || (!cycleAction && !['available','cleaning'].includes(body.action))) return scannerError('Action invalide.', 400)
      const { error } = await db.rpc('scanner_incubator_transition', {
        ...common, p_cycle: cycleAction ? body.cycleId : null, p_action: body.action,
        p_partial: body.partial === true, p_zone: clean(body.zone) || 'UTC',
      })
      if (error?.code === 'P0001') return scannerError(error.message, 409)
      if (error) throw error
    }
    return NextResponse.json({ kind: 'incubator', ...await state(context.hatcheryId, barcode) })
  } catch (error) {
    console.error('Incubator operation failed', error)
    return scannerError('Impossible d’enregistrer. Vérifiez la connexion puis réessayez.', 500)
  }
}
