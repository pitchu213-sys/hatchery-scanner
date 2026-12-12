'use client'

import { useRef, useState } from 'react'
import CameraScanner from '@/components/CameraScanner'
import ChariotRack, { ReceptionComposition } from '@/components/ChariotRack'
import { previewContents, rackReceptions, receptionColor } from '@/lib/chariot-visual'
import {
  capacityAt, chariotDimensions, maxPlateauCapacity, maxPlateauCount, plateauCapacity, plateauCount, suggestPlateaux,
  type Chariot, type TriageState,
} from '@/lib/chariot-allocation'
import type { ScannerLot } from '@/lib/lot-qr'

interface Props {
  lot: ScannerLot
  state: TriageState
  setState: (state: TriageState) => void
  request: <T>(body?: Record<string, unknown>) => Promise<T>
}

const button = 'rounded-lg border border-slate-200 p-3 text-left font-semibold disabled:opacity-50'
const primary = 'rounded-lg bg-indigo-700 p-3 font-semibold text-white disabled:opacity-50'
const format = (quantity: number) => quantity.toLocaleString('fr-FR')

export default function ChariotAllocation({ lot, state, setState, request }: Props) {
  const [mode, setMode] = useState<'idle' | 'scan' | 'number' | 'associate'>('idle')
  const [chariot, setChariot] = useState<Chariot | null>(null)
  const [barcode, setBarcode] = useState('')
  const [number, setNumber] = useState('')
  const [trayCount, setTrayCount] = useState(String(plateauCount))
  const [trayCapacity, setTrayCapacity] = useState(String(plateauCapacity))
  const [proposal, setProposal] = useState<Record<number, number>>({})
  const [loadingMode, setLoadingMode] = useState<'automatic' | 'manual'>('automatic')
  const [selected, setSelected] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  const pending = useRef<{ key: string; id: string } | null>(null)

  const net = state.triage?.incube ?? 0
  const assigned = state.allocations.reduce((total, allocation) => total + allocation.quantity, 0)
  const remaining = Math.max(0, net - assigned)
  const dimensions = chariotDimensions(chariot ?? undefined)
  const capacity = chariot ? Array.from({ length: dimensions.count }, (_, index) => index + 1)
    .reduce((total, position) => total + capacityAt(chariot.contents, position, lot.id, dimensions.capacity), 0) : 0
  const quantity = Object.values(proposal).reduce((total, value) => total + value, 0)
  const maximum = Math.min(remaining, capacity)
  const preview = previewContents(chariot?.contents ?? [], proposal, {
    lot_id: lot.id, reception: lot.bon_reception_no,
    lot: lot.code_rotation?.trim() || lot.rotation_code?.trim() || lot.bon_reception_no,
    reception_date: lot.reception_date,
  })
  const status = remaining === 0 ? 'Affectation terminée' : assigned ? 'Affectation en cours' : 'Triage enregistré'

  function openChariot(cart: Chariot) {
    setChariot(cart)
    setMode('idle')
    setLoadingMode('automatic')
    setSelected(null)
    setProposal(suggestPlateaux(cart.contents, lot.id, remaining, cart))
  }

  async function run(operation: () => Promise<void>) {
    if (active.current) return
    active.current = true
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opération impossible.')
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  function lookup(field: 'number' | 'barcode', value: string) {
    void run(async () => {
      if (field === 'barcode') setMode('idle')
      const result = await request<{ chariot: Chariot | null }>({ action: 'lookup', field, value })
      if (result.chariot) {
        openChariot(result.chariot)
      } else if (field === 'barcode') {
        setBarcode(value)
        setNumber('')
        setTrayCount(String(plateauCount))
        setTrayCapacity(String(plateauCapacity))
        setMode('associate')
      } else {
        setError('Aucun chariot ne correspond à ce numéro. Scannez son code-barres pour l’associer.')
      }
    })
  }

  function confirm() {
    if (!chariot) return
    const plateaux = Object.fromEntries(Object.entries(proposal).filter(([, qty]) => qty > 0))
    const key = JSON.stringify([chariot.id, plateaux])
    void run(async () => {
      if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() }
      const updated = await request<TriageState>({
        action: 'allocate', requestId: pending.current.id, chariotId: chariot.id, plateaux,
      })
      pending.current = null
      setState(updated)
      setChariot(null)
      setProposal({})
      setMode('idle')
    })
  }

  return (
    <section className="space-y-5">
      <div className="rounded-2xl bg-slate-900 p-5 text-white">
        <h2 className="text-xl font-bold">{status}</h2>
        <p className="text-sm text-slate-300">Réception {lot.bon_reception_no} · Triage {state.triage?.bon_triage}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div><dt>OAC à affecter</dt><dd className="text-2xl font-bold">{format(net)}</dd></div>
          <div><dt>OAC affectés</dt><dd className="text-2xl font-bold">{format(assigned)}</dd></div>
        </dl>
        <p className="mt-3">Reste à affecter : <strong>{format(remaining)} OAC</strong></p>
      </div>

      {remaining > 0 && !chariot && (
        <div className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
          <h3 className="font-bold">Affectation aux chariots</h3>
          {mode === 'idle' && (
            <>
              <button type="button" className={`${primary} w-full`} disabled={busy} onClick={() => {
                setError('')
                setMode('scan')
              }}>Scanner le code-barres du chariot</button>
              <button type="button" className={`${button} w-full`} disabled={busy} onClick={() => {
                setError('')
                setNumber('')
                setMode('number')
              }}>Entrer N° Chariot</button>
            </>
          )}
          {mode === 'scan' && (
            <CameraScanner barcodeOnly onScan={value => lookup('barcode', value)}
              hint="Cadrez le code-barres existant" />
          )}
          {mode === 'number' && (
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); lookup('number', number) }}>
              <label className="block">N° Chariot
                <input className="mt-1 w-full rounded-lg border p-2" required maxLength={120}
                  value={number} onChange={event => setNumber(event.target.value)} />
              </label>
              <button className={primary} disabled={busy}>Rechercher</button>
            </form>
          )}
          {mode === 'associate' && (
            <form className="space-y-3" onSubmit={event => {
              event.preventDefault()
              void run(async () => {
                const result = await request<{ chariot: Chariot }>({
                  action: 'associate', number, barcode, plateau_count: Number(trayCount), plateau_capacity: Number(trayCapacity),
                })
                openChariot(result.chariot)
              })
            }}>
              <h4 className="font-semibold">Nouveau chariot</h4>
              <div className="rounded-xl bg-teal-50 p-3 text-sm text-teal-900">
                <p>Code-barres détecté</p><strong className="break-all">{barcode}</strong>
                <p className="text-xs">Code original du chariot</p>
              </div>
              <label className="block">N° Chariot
                <input className="mt-1 w-full rounded-lg border p-2" value={number}
                  onChange={event => setNumber(event.target.value)} maxLength={120} placeholder="Ex : 125" required />
              </label>
              <label className="block">Nombre de plateaux
                <input className="mt-1 w-full rounded-lg border p-2" type="number" required min={1} max={maxPlateauCount}
                  value={trayCount} onChange={event => setTrayCount(event.target.value)} />
              </label>
              <label className="block">Capacité par plateau
                <input className="mt-1 w-full rounded-lg border p-2" type="number" required min={1} max={maxPlateauCapacity}
                  value={trayCapacity} onChange={event => setTrayCapacity(event.target.value)} />
              </label>
              <div className="rounded-xl bg-slate-100 p-3 text-sm">
                <p>Capacité totale</p><output className="font-bold">{format(Number(trayCount) * Number(trayCapacity))} OAC</output>
              </div>
              <button className={primary + ' w-full'} disabled={busy}>Enregistrer le chariot</button>
            </form>
          )}
          {mode !== 'idle' && (
            <button type="button" className="block text-sm font-semibold text-indigo-700" disabled={busy}
              onClick={() => { setMode('idle'); setError('') }}>Annuler</button>
          )}
        </div>
      )}

      {chariot && (
        <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Chariot {chariot.number}</h3>
            <button type="button" className="text-sm font-semibold text-indigo-700" disabled={busy}
              onClick={() => { setChariot(null); setError('') }}>Changer de chariot</button>
          </div>
          <p className="text-sm">{format(capacity)} places disponibles pour cette réception</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={button} aria-pressed={loadingMode === 'automatic'} disabled={busy}
              onClick={() => {
                if (loadingMode === 'automatic') return
                setLoadingMode('automatic')
                setProposal(suggestPlateaux(chariot.contents, lot.id, quantity || maximum, chariot))
              }}>Remplissage automatique</button>
            <button type="button" className={button} aria-pressed={loadingMode === 'manual'} disabled={busy}
              onClick={() => {
                if (loadingMode === 'manual') return
                setLoadingMode('manual')
                setProposal({})
                setSelected(null)
              }}>Remplissage manuel</button>
          </div>
          {loadingMode === 'automatic' ? <label className="block text-sm font-semibold">Quantité à charger
            <input className="mt-1 w-full rounded-lg border p-2" type="number" min="0" max={maximum}
              value={quantity} disabled={busy} onChange={event => {
                const amount = Math.min(maximum, Math.max(0, Math.trunc(Number(event.target.value) || 0)))
                setProposal(suggestPlateaux(chariot.contents, lot.id, amount, chariot))
              }} />
          </label> : <p className="text-sm">Sélectionnez les plateaux à charger. Total proposé : <strong>{format(quantity)} OAC</strong>.</p>}
          {loadingMode === 'automatic' && quantity > 0 && (
            <button type="button" className={button} disabled={busy}
              onClick={() => setLoadingMode('manual')}>Ajuster la proposition</button>
          )}
          <ChariotRack contents={preview} dimensions={chariot} proposal={proposal} selected={selected} onSelect={setSelected} />
          <ReceptionComposition contents={preview} proposedId={lot.id} proposedQuantity={quantity} />
          {selected !== null && (
            <div className="space-y-2 rounded-xl bg-slate-100 p-3 text-sm">
              <h4 className="font-semibold">Plateau {selected <= dimensions.frontCount ? 'avant' : 'arrière'} n° {selected <= dimensions.frontCount ? selected : selected - dimensions.frontCount}</h4>
              {rackReceptions(preview.filter(item => item.position === selected)).map(item => (
                <p key={item.lot_id} className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded" style={{ background: receptionColor(item.lot_id) }} />{item.lot} · {item.reception} · {item.quantity} OAC</p>
              ))}
              {loadingMode === 'manual' ? (
                <label className="block">OAC à ajouter sur ce plateau
                  <input className="ml-2 w-20 rounded border p-1" type="number" min="0" disabled={busy}
                    max={capacityAt(chariot.contents, selected, lot.id, dimensions.capacity)} value={proposal[selected] ?? 0}
                    onChange={event => {
                      const limit = Math.min(capacityAt(chariot.contents, selected, lot.id, dimensions.capacity),
                        remaining - quantity + (proposal[selected] ?? 0))
                      const next = Math.max(0, Math.min(limit, Math.trunc(Number(event.target.value) || 0)))
                      setProposal({ ...proposal, [selected]: next })
                    }} />
                </label>
              ) : <p>{proposal[selected] ?? 0} OAC proposés pour cette réception</p>}
            </div>
          )}
          <button type="button" className={`${primary} w-full`} disabled={busy || quantity <= 0 || quantity > remaining}
            onClick={confirm}>{busy ? 'Enregistrement…' : 'Confirmer l’affectation'}</button>
        </div>
      )}

      {state.allocations.length > 0 ? (
        <ul className="space-y-2 rounded-2xl bg-white p-5 text-sm shadow-sm">
          {state.allocations.map(allocation => <li key={allocation.number}>
            Chariot {allocation.number} · <strong>{format(allocation.quantity)} OAC</strong>
          </li>)}
        </ul>
      ) : <p className="text-sm text-slate-600">Aucun chariot affecté pour le moment.</p>}
      {busy && !chariot && <p role="status">Chargement…</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
    </section>
  )
}
