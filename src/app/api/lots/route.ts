import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { lotIdPattern } from '@/lib/lot-qr'
import { getScannerActor, scannerError } from '@/lib/scanner-access'

export const dynamic = 'force-dynamic'

const lotSelection = 'id, code_rotation, rotation_code, bon_reception_no, bon_integre_no, reception_date, oeufs_entiers, accepted_qty, responsable, strain, batiment, closed_at'
const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const jsonNoStore = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function GET(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error

    const { searchParams } = new URL(req.url)
    const code = searchParams.get('code')?.trim()

    if (!code) {
      return scannerError('Code manquant', 400)
    }

    const cleanCode = code.replace(/^LOT-/i, '').trim()
    const query = () => supabaseAdmin.from('lots')
      .select(lotSelection)
      .eq('hatchery_id', context.hatcheryId)

    if (lotIdPattern.test(cleanCode)) {
      const { data, error } = await query().eq('id', cleanCode).maybeSingle()
      if (error) throw error
      return jsonNoStore({ lot: data })
    }

    // Previously printed labels use rotation codes or reception numbers.
    const candidates = Array.from(new Set([code, cleanCode].filter(Boolean)))
    const [rotation, legacyRotation, reception] = await Promise.all([
      query().in('rotation_code', candidates).limit(2),
      query().in('code_rotation', candidates).limit(2),
      query().in('bon_reception_no', candidates).limit(2),
    ])
    if (rotation.error) throw rotation.error
    if (legacyRotation.error && !(legacyRotation.error.code === '42703' && /code_rotation/i.test(legacyRotation.error.message))) {
      throw legacyRotation.error
    }
    if (reception.error) throw reception.error

    const matches = new Map(
      [...rotation.data, ...(legacyRotation.data ?? []), ...reception.data].map(lot => [lot.id, lot])
    )
    if (matches.size > 1) {
      return scannerError('Ce QR code correspond à plusieurs lots. Utilisez l’étiquette propre au lot.', 409)
    }
    return jsonNoStore({ lot: matches.values().next().value ?? null })
  } catch (err: any) {
    console.error('API GET /api/lots error:', err)
    return scannerError(err.message || 'Erreur serveur', 500)
  }
}

export async function POST(req: Request) {
  try {
    const context = await getScannerActor(req)
    if (context.error) return context.error

    let body: Record<string, unknown>
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return scannerError('Requête invalide.', 400)
      }
      body = parsed as Record<string, unknown>
    } catch {
      return scannerError('Requête JSON invalide.', 400)
    }

    const rotationCode = clean(body.rotation_code ?? body.code_rotation)
    const rawBonNo = clean(body.bon_reception_no)
    const receptionDate = clean(body.reception_date) || new Date().toISOString().split('T')[0]
    const qty = Number(body.quantity)
    const age = body.flock_age_weeks === undefined || body.flock_age_weeks === null || body.flock_age_weeks === ''
      ? NaN
      : Number(body.flock_age_weeks)

    if (!rotationCode || rotationCode.length > 120) {
      return scannerError('Nom du lot (Rotation) requis.', 400)
    }
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 2147483647) {
      return scannerError('Quantité reçue invalide.', 400)
    }
    if (!Number.isSafeInteger(age) || age < 1 || age > 500) {
      return scannerError('Âge des mères (semaines) invalide.', 400)
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receptionDate)) {
      return scannerError('Date de réception invalide.', 400)
    }

    const bonNo = rawBonNo || `${rotationCode}-${Date.now().toString().slice(-4)}`
    if (bonNo.length > 120) {
      return scannerError('N° Bon de réception invalide.', 400)
    }

    // Validate that the selected rotation belongs to the authenticated hatchery.
    const { data: rotation, error: rotationError } = await supabaseAdmin
      .from('rotations')
      .select('code, hatchery_id, souche, batiment, f_depart, date_entree')
      .eq('hatchery_id', context.hatcheryId)
      .eq('code', rotationCode)
      .maybeSingle()

    if (rotationError) throw rotationError
    if (!rotation) {
      return scannerError('Rotation introuvable ou non autorisée pour ce couvoir.', 403)
    }

    // Prevent duplicate bon_reception_no within the same hatchery.
    const { data: existingBon, error: existingError } = await supabaseAdmin
      .from('lots')
      .select('id')
      .eq('hatchery_id', context.hatcheryId)
      .eq('bon_reception_no', bonNo)
      .limit(1)
      .maybeSingle()

    if (existingError) throw existingError
    if (existingBon) {
      return scannerError('Ce numéro de bon de réception existe déjà pour ce couvoir.', 409)
    }

    const payload = {
      hatchery_id: context.hatcheryId,
      bon_reception_no: bonNo,
      rotation_code: rotation.code,
      reception_date: receptionDate,
      accepted_qty: qty,
      oeufs_entiers: qty,
      flock_age_weeks: age,
      strain: rotation.souche || clean(body.strain) || 'Arbor',
      batiment: rotation.batiment ?? (clean(body.batiment) || null),
      farm_name: rotation.f_depart ?? (clean(body.farm_name) || null),
      date_entree: rotation.date_entree ?? (clean(body.date_entree) || null),
      transporteur: clean(body.transporteur) || null,
      chauffeur_nom: clean(body.chauffeur_nom) || null,
      responsable: clean(body.responsable) || null,
      source: 'manual',
      created_at: new Date().toISOString(),
    }

    const { data, error } = await supabaseAdmin
      .from('lots')
      .insert(payload)
      .select(lotSelection)
      .single()

    if (error) {
      if (error.code === '23505') {
        return scannerError('Ce numéro de bon de réception existe déjà pour ce couvoir.', 409)
      }
      console.error('Error inserting lot into Supabase:', error)
      return scannerError(error.message || 'Erreur lors de la création du lot.', 500)
    }

    if (!data || !lotIdPattern.test(data.id ?? '')) {
      return scannerError('Identifiant UUID du lot invalide après insertion.', 500)
    }

    return jsonNoStore({ success: true, lot: data }, 201)
  } catch (err: any) {
    console.error('API /api/lots error:', err)
    return scannerError(err.message || 'Erreur interne du serveur', 500)
  }
}
