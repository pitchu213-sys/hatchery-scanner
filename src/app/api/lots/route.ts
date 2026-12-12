import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { lotIdPattern } from '@/lib/lot-qr'
import { scannerHatcheryId as hatcheryId } from '@/lib/scanner-access'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const code = searchParams.get('code')?.trim()

    if (!code) {
      return NextResponse.json({ error: 'Code manquant' }, { status: 400 })
    }

    const cleanCode = code.replace(/^LOT-/i, '')
    const query = () => supabaseAdmin.from('lots')
      .select('id, code_rotation, rotation_code, bon_reception_no, bon_integre_no, reception_date, oeufs_entiers, accepted_qty, responsable, strain, batiment, closed_at')
      .eq('hatchery_id', hatcheryId)

    if (lotIdPattern.test(cleanCode)) {
      const { data, error } = await query().eq('id', cleanCode).maybeSingle()
      if (error) throw error
      return NextResponse.json({ lot: data })
    }

    // Previously printed labels use rotation codes or reception numbers.
    const candidates = [code, cleanCode]
    const [rotation, reception] = await Promise.all([
      query().in('code_rotation', candidates).limit(2),
      query().in('bon_reception_no', candidates).limit(2),
    ])
    if (rotation.error) throw rotation.error
    if (reception.error) throw reception.error
    const matches = new Map([...rotation.data, ...reception.data].map(lot => [lot.id, lot]))
    if (matches.size > 1) {
      return NextResponse.json({
        error: 'Ce QR code correspond à plusieurs lots. Utilisez l’étiquette propre au lot.',
      }, { status: 409 })
    }
    return NextResponse.json({ lot: matches.values().next().value ?? null })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Erreur serveur' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const {
      code_rotation,
      bon_reception_no,
      reception_date,
      flock_age_weeks,
      strain,
      batiment,
      farm_name,
      date_entree,
      chauffeur_nom,
      transporteur,
      responsable,
      quantity,
    } = body

    if (!code_rotation || !quantity) {
      return NextResponse.json(
        { error: 'Nom du lot (Rotation) et quantité reçue requis.' },
        { status: 400 }
      )
    }

    const qty = Math.max(1, Number(quantity) || 1000)
    const age = Math.max(1, Number(flock_age_weeks) || 30)
    const bonNo = bon_reception_no?.toString().trim() || `${code_rotation}-${Date.now().toString().slice(-4)}`

    // Build payload matching PostgreSQL schema for Hatchery App
    const payload = {
      hatchery_id: hatcheryId,
      bon_reception_no: bonNo,
      code_rotation: code_rotation,
      reception_date: reception_date || new Date().toISOString().split('T')[0],
      accepted_qty: qty,
      oeufs_entiers: qty,
      flock_age_weeks: age,
      flock_age: age,
      strain: strain || 'Arbor',
      batiment: batiment || null,
      farm_name: farm_name || null,
      date_entree: date_entree || null,
      transporteur: transporteur || null,
      chauffeur_nom: chauffeur_nom || null,
      responsable: responsable || null,
      source: 'manual',
      created_at: new Date().toISOString(),
    }

    const { data, error } = await supabaseAdmin
      .from('lots')
      .insert(payload)
      .select()

    if (error) {
      console.error('Error inserting lot into Supabase:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, lot: data?.[0] })
  } catch (err: any) {
    console.error('API /api/lots error:', err)
    return NextResponse.json(
      { error: err.message || 'Erreur interne du serveur' },
      { status: 500 }
    )
  }
}
