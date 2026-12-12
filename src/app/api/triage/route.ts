import { NextResponse } from 'next/server'
import { lotIdPattern } from '@/lib/lot-qr'
import { supabaseAdmin as db } from '@/lib/supabase-admin'
import { maxPlateauCapacity, maxPlateauCount, plateauCapacity, plateauCount } from '@/lib/chariot-allocation'
import { getScannerActor, scannerError as errorResponse } from '@/lib/scanner-access'

const triageSelection = 'id, bon_triage, incube'

async function getContext(req: Request, lotId: unknown) {
  const context = await getScannerActor(req)
  if (context.error) return { error: context.error }
  if (typeof lotId !== 'string' || !lotIdPattern.test(lotId)) {
    return { error: errorResponse('Réception invalide.', 400) }
  }

  const lot = await db.from('lots').select('id, hatchery_id, closed_at').eq('id', lotId).maybeSingle()
  if (lot.error) throw lot.error
  if (!lot.data) return { error: errorResponse('Réception introuvable.', 404) }
  if (!context.isSuperAdmin && context.hatcheryId !== lot.data.hatchery_id) {
    return { error: errorResponse('Accès interdit à ce couvoir.', 403) }
  }
  if (lot.data.closed_at) return { error: errorResponse('Cette réception est clôturée.', 409) }

  return { lotId, hatcheryId: lot.data.hatchery_id as string, actor: context.actor }
}

async function getTriageState(lotId: string) {
  const { data, error } = await db.from('triages').select(triageSelection)
    .eq('lot_id', lotId).limit(2)
  if (error) throw error
  if (data.length > 1) return errorResponse('Plusieurs triages existent pour cette réception.', 409)

  const triage = data[0] ?? null
  const quantities = new Map<string, number>()
  if (triage) {
    const { data: lines, error: allocationError } = await db.from('scanner_allocations')
      .select('scanner_chariot_loads!inner(scanner_chariots!inner(number)), scanner_allocation_plateaux(quantity)')
      .eq('triage_id', triage.id)
    if (allocationError) throw allocationError
    const rows = lines as unknown as {
      scanner_chariot_loads: { scanner_chariots: { number: string } }
      scanner_allocation_plateaux: { quantity: number }[]
    }[]
    for (const row of rows) {
      const number = row.scanner_chariot_loads.scanner_chariots.number
      const quantity = row.scanner_allocation_plateaux.reduce((total, plateau) => total + plateau.quantity, 0)
      quantities.set(number, quantity + (quantities.get(number) ?? 0))
    }
  }

  return NextResponse.json({ triage, allocations: Array.from(quantities, ([number, quantity]) => ({ number, quantity })) })
}

async function getChariot(hatcheryId: string, field: 'number' | 'barcode', value: string) {
  const { data: cart, error } = await db.from('scanner_chariots').select('id, number, barcode, plateau_count, plateau_capacity')
    .eq('hatchery_id', hatcheryId).eq(field, value).maybeSingle()
  if (error || !cart) {
    if (error) throw error
    return NextResponse.json({ chariot: null })
  }

  const { data: load, error: loadError } = await db.from('scanner_chariot_loads').select('id, incubation_confirmed_at')
    .eq('chariot_id', cart.id).is('closed_at', null).maybeSingle()
  if (loadError) throw loadError
  if (!load) return NextResponse.json({ chariot: { ...cart, contents: [] } })
  if (load.incubation_confirmed_at) return errorResponse('Ce chariot est déjà en incubation.', 409)

  const { data, error: contentsError } = await db.from('scanner_allocations')
    .select('triages!inner(lots!inner(id, bon_reception_no, code_rotation, rotation_code, reception_date)), scanner_allocation_plateaux(position, quantity)')
    .eq('load_id', load.id)
  if (contentsError) throw contentsError
  const rows = data as unknown as {
    triages: { lots: { id: string; bon_reception_no: string; code_rotation: string | null; rotation_code: string | null; reception_date: string } }
    scanner_allocation_plateaux: { position: number; quantity: number }[]
  }[]
  const contents = rows.flatMap(row => row.scanner_allocation_plateaux.map(plateau => ({
    ...plateau, lot_id: row.triages.lots.id, reception: row.triages.lots.bon_reception_no,
    lot: row.triages.lots.code_rotation?.trim() || row.triages.lots.rotation_code?.trim() || row.triages.lots.bon_reception_no,
    reception_date: row.triages.lots.reception_date,
  })))
  return NextResponse.json({ chariot: { ...cart, contents } })
}

const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const validIdentifier = (value: string) => value.length > 0 && value.length <= 120

export async function GET(req: Request) {
  try {
    const context = await getContext(req, new URL(req.url).searchParams.get('lotId'))
    return context.error ?? await getTriageState(context.lotId!)
  } catch (error) {
    console.error('Triage lookup failed', error)
    return errorResponse('Impossible de charger le triage. Réessayez.', 500)
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const context = await getContext(req, body.lotId)
    if (context.error) return context.error
    const { lotId, hatcheryId, actor } = context
    const common = { p_lot_id: lotId, p_hatchery_id: hatcheryId, p_actor: actor }

    if (body.action === 'save') {
      const bon = clean(body.bon_triage)
      const date = clean(body.triage_date)
      const responsable = clean(body.responsable)
      const mouvement = clean(body.bon_mouvement)
      if (!validIdentifier(bon) || !validIdentifier(responsable) || mouvement.length > 120
        || !/^\d{4}-\d{2}-\d{2}$/.test(date)
        || ![body.casse, body.jete].every(qty => Number.isSafeInteger(qty) && qty >= 0 && qty <= 2147483647)) {
        return errorResponse('Vérifiez les champs du triage.', 400)
      }
      const { error } = await db.rpc('scanner_save_triage', {
        ...common, p_bon: bon, p_date: date, p_mouvement: mouvement || null,
        p_responsable: responsable, p_casse: body.casse, p_jete: body.jete,
      })
      if (error?.code === 'P0001' || error?.code === '22008') return errorResponse(error.message, 400)
      if (error) throw error
      return await getTriageState(lotId)
    }

    const { data: triage, error: triageError } = await db.from('triages')
      .select('id').eq('lot_id', lotId).maybeSingle()
    if (triageError) throw triageError
    if (!triage) return errorResponse('Enregistrez d’abord le triage.', 409)

    if (body.action === 'lookup') {
      const value = clean(body.value)
      if (!validIdentifier(value) || !['number', 'barcode'].includes(body.field)) {
        return errorResponse('Identifiant du chariot invalide.', 400)
      }
      return await getChariot(hatcheryId, body.field, value)
    }

    if (body.action === 'associate') {
      const number = clean(body.number)
      const barcode = clean(body.barcode)
      const trayCount = body.plateau_count ?? plateauCount
      const trayCapacity = body.plateau_capacity ?? plateauCapacity
      if (!validIdentifier(number) || !validIdentifier(barcode)) {
        return errorResponse('Indiquez le numéro et le code-barres du chariot.', 400)
      }
      if (!Number.isInteger(trayCount) || trayCount < 1 || trayCount > maxPlateauCount
        || !Number.isInteger(trayCapacity) || trayCapacity < 1 || trayCapacity > maxPlateauCapacity) {
        return errorResponse('Indiquez un nombre de plateaux et une capacité valides.', 400)
      }
      const linked = await db.from('scanner_chariots').update({ barcode })
        .eq('hatchery_id', hatcheryId).eq('number', number).is('barcode', null).select('id').maybeSingle()
      if (linked.data) return await getChariot(hatcheryId, 'barcode', barcode)
      if (linked.error && linked.error.code !== '23505') throw linked.error
      const error = linked.error ?? (await db.from('scanner_chariots')
        .insert({ hatchery_id: hatcheryId, number, barcode, plateau_count: trayCount, plateau_capacity: trayCapacity })).error
      if (error?.code === '23505') {
        const response = await getChariot(hatcheryId, 'barcode', barcode)
        const current = await response.json()
        if (current.chariot?.number === number) return NextResponse.json(current)
        return errorResponse('Ce numéro ou ce code-barres est déjà associé à un autre chariot.', 409)
      }
      if (error) throw error
      return await getChariot(hatcheryId, 'barcode', barcode)
    }

    if (body.action === 'allocate') {
      if (!lotIdPattern.test(clean(body.chariotId)) || !lotIdPattern.test(clean(body.requestId))) {
        return errorResponse('Demande d’affectation invalide.', 400)
      }
      const { error } = await db.rpc('scanner_allocate_chariot', {
        ...common, p_chariot_id: body.chariotId, p_request_id: body.requestId, p_plateaux: body.plateaux,
      })
      if (error?.code === 'P0001') return errorResponse(error.message, 409)
      if (error) throw error
      return await getTriageState(lotId)
    }

    return errorResponse('Action inconnue.', 400)
  } catch (error) {
    console.error('Triage operation failed', error)
    return errorResponse('Impossible de terminer cette opération. Réessayez.', 500)
  }
}
