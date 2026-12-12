'use client'

import { useEffect, useState } from 'react'
import { Cog6ToothIcon, PlusIcon, QrCodeIcon } from '@heroicons/react/24/outline'
import { useScannerSession } from '@/lib/scanner-session'
import { machineLabels, requestRoom, type MachineStatus, type RoomLayout, type RoomMachine, type RoomSnapshot, type RoomTile } from '@/lib/incubation-room'
import { storageDays } from '@/lib/scanner-storage'

const panel = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm'
const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50'
const primary = 'rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50'
const cellKey = (x: number, y: number) => `${x}:${y}`
const fmt = (n: number) => n.toLocaleString('fr-FR')
const colors: Record<MachineStatus, string> = {
  available: 'bg-emerald-100 text-emerald-900', loading: 'bg-sky-100 text-sky-900',
  incubating: 'bg-violet-100 text-violet-900', transferring: 'bg-amber-100 text-amber-900',
  cleaning: 'bg-slate-200 text-slate-900',
}

function MachineCard({ machine, onOpen }: { machine: RoomMachine; onOpen: (barcode: string) => void }) {
  const filled = Math.round(machine.oac / machine.max_oac * 100)
  return <button type="button" onClick={() => onOpen(machine.barcode)}
    className="h-full w-full space-y-1 rounded-lg border border-slate-400 bg-gradient-to-b from-white to-slate-100 p-2 text-left shadow-sm hover:border-teal-700">
    <div className="border-b border-slate-300 pb-1">
      <span className="block text-sm font-bold break-words">Inc. {machine.number}</span>
      <span className="block text-xs text-slate-600">{machine.machine_type}</span>
    </div>
    <div className={`inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${colors[machine.status]}`}>{machineLabels[machine.status]}</div>
    <div className="text-xs text-slate-700">{machine.carts}/{machine.slot_count} ch. · {filled} %</div>
    <progress className="block h-1.5 w-full accent-teal-700" max={machine.max_oac} value={machine.oac} aria-label="Remplissage" />
    {machine.start_dates.length > 0 && <p className="text-xs font-semibold">{machine.start_dates.map(d => `J+${storageDays(d)}`).join(' · ')}</p>}
  </button>
}

export default function IncubationRoomPlan({ onOpen, onScan }: {
  onOpen: (barcode: string) => void
  onScan: (intent: 'incubator' | 'register') => void
}) {
  const { client, token, checking, error: connectionError, retry } = useScannerSession()
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null)
  const [draft, setDraft] = useState<RoomLayout | null>(null)
  const [point, setPoint] = useState({ x: 1, y: 1 })
  const [filter, setFilter] = useState<MachineStatus | 'all' | 'empty'>('all')
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    if (!token) { setSnapshot(null); return }
    const controller = new AbortController()
    let loading = false
    const refresh = async () => {
      if (loading || document.visibilityState === 'hidden') return
      loading = true
      try {
        const data = await requestRoom(token, controller.signal)
        if (!controller.signal.aborted) { setSnapshot(data); setLoadError('') }
      } catch (err) {
        if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : 'Chargement impossible.')
      } finally { loading = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 15000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [token, generation])

  if (checking) return <p role="status">Vérification de la session…</p>
  if (!token) return <section className={panel}>
    <h2 className="text-lg font-bold">Salle d’incubation</h2>
    {connectionError ? <><p role="alert">{connectionError}</p><button className={button} onClick={retry}>Réessayer</button></>
      : <form className="space-y-3" onSubmit={async event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        setBusy(true)
        setError('')
        try {
          const result = await client?.auth.signInWithPassword({
            email: String(fields.get('email')), password: String(fields.get('password')),
          })
          if (!result || result.error) throw new Error('Vérifiez vos identifiants Hatchery.')
        } catch (err) { setError(err instanceof Error ? err.message : 'Connexion impossible.') }
        finally { setBusy(false) }
      }}>
        <p>Connectez-vous avec votre compte Hatchery App.</p>
        <label className="block">Email<input name="email" type="email" autoComplete="username" className="block w-full rounded border p-2" required /></label>
        <label className="block">Mot de passe<input name="password" type="password" autoComplete="current-password" className="block w-full rounded border p-2" required /></label>
        <button className={primary} disabled={busy}>Se connecter</button>
      </form>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </section>

  const layout = draft ?? snapshot?.layout
  const machines = snapshot?.machines ?? []
  const byId = new Map(machines.map(machine => [machine.id, machine]))
  const tiles = new Map(layout?.tiles.map(tile => [cellKey(tile.x, tile.y), tile]) ?? [])
  const placed = new Set(layout?.tiles.flatMap(tile => tile.kind === 'incubator' ? [tile.machine_id] : []))
  const matches = (machine: RoomMachine) => filter === 'all' || (filter === 'empty' ? machine.carts === 0 : machine.status === filter)
  const unplaced = machines.filter(machine => !placed.has(machine.id) && matches(machine))
  const currentTile = tiles.get(cellKey(point.x, point.y))
  const currentValue = currentTile?.kind === 'incubator' ? currentTile.machine_id : currentTile?.kind ?? ''

  function setTile(value: string) {
    if (!draft) return
    const next = draft.tiles.filter(tile => (tile.x !== point.x || tile.y !== point.y)
      && (tile.kind !== 'incubator' || tile.machine_id !== value))
    if (value) {
      const tile: RoomTile = value === 'aisle' || value === 'door'
        ? { ...point, kind: value } : { ...point, kind: 'incubator', machine_id: value }
      next.push(tile)
    }
    setDraft({ ...draft, tiles: next })
  }

  function resize(dimension: 'columns' | 'rows', value: number) {
    if (!draft || !Number.isInteger(value) || value < 1 || value > 20) return
    if (draft.tiles.some(tile => (dimension === 'columns' ? tile.x : tile.y) > value)) {
      setError('Déplacez les éléments hors de la zone avant de réduire le plan.')
      return
    }
    setError('')
    setDraft({ ...draft, [dimension]: value })
    setPoint({ x: 1, y: 1 })
  }

  return <section className="space-y-4">
    <div className={panel}>
      <h2 className="text-xl font-bold">Salle d’incubation</h2>
      {snapshot && <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[['Incubateurs', snapshot.count], ['OAC', snapshot.oac], ['Disponibles', snapshot.available], ['En fonctionnement', snapshot.active]].map(([label, n]) =>
          <div key={label} className="rounded-lg bg-teal-50 p-2"><dt className="text-xs">{label}</dt><dd className="text-lg font-bold">{fmt(Number(n))}</dd></div>)}
      </dl>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} onClick={() => onScan('incubator')}><QrCodeIcon className="mr-1 inline h-4 w-4" />Scanner un incubateur</button>
        <button className={button} onClick={() => onScan('register')}><PlusIcon className="mr-1 inline h-4 w-4" />Ajouter un incubateur</button>
        {snapshot?.canEdit && !draft && <button className={button} onClick={() => {
          setError(''); setPoint({ x: 1, y: 1 }); setDraft(snapshot.layout ?? { revision: 0, columns: 6, rows: 4, tiles: [] })
        }}><Cog6ToothIcon className="mr-1 inline h-4 w-4" />Modifier le plan</button>}
      </div>
    </div>
    {(error || loadError) && <div className="rounded-lg bg-red-50 p-3 text-red-800" role="alert">
      <p>{error || loadError}</p><button className="mt-2 text-sm font-semibold underline" onClick={() => { setError(''); setLoadError(''); setGeneration(n => n + 1) }}>Actualiser</button>
    </div>}
    {!snapshot && !error && !loadError && <p role="status">Chargement de la salle…</p>}
    {snapshot && !draft && <label className="block text-sm font-semibold">État
      <select className="ml-2 rounded-lg border bg-white p-2" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
        <option value="all">Tous</option>
        <option value="empty">Vides</option>
        {Object.entries(machineLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>}
    {draft && <div className={panel}>
      <div className="flex flex-wrap gap-3">
        <label>Colonnes <input className="w-16 rounded border p-1" type="number" min={1} max={20}
          value={draft.columns} disabled={busy} onChange={event => resize('columns', Number(event.target.value))} /></label>
        <label>Rangées <input className="w-16 rounded border p-1" type="number" min={1} max={20}
          value={draft.rows} disabled={busy} onChange={event => resize('rows', Number(event.target.value))} /></label>
      </div>
      <label className="block">Case {point.x} / {point.y}
        <select className="mt-1 block w-full rounded border p-2" value={currentValue} disabled={busy} onChange={event => setTile(event.target.value)}>
          <option value="">Case vide</option><option value="aisle">Couloir</option><option value="door">Porte</option>
          {machines.map(machine => <option key={machine.id} value={machine.id}>{machine.number} · {machine.machine_type}</option>)}
        </select>
      </label>
      <p className="text-xs text-slate-600">Touchez une case puis choisissez son contenu. Sélectionner un incubateur déjà placé le déplace.</p>
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={busy} onClick={async () => {
          setError(''); setBusy(true)
          try {
            await requestRoom(token, undefined, draft)
            setSnapshot(await requestRoom(token))
            setDraft(null)
          } catch (err) { setError(err instanceof Error ? err.message : 'Enregistrement impossible.') }
          finally { setBusy(false) }
        }}>Enregistrer le plan</button>
        <button className={button} disabled={busy} onClick={() => { setDraft(null); setError('') }}>Annuler</button>
      </div>
    </div>}
    {layout && <div className="overflow-x-auto rounded-2xl border-4 border-slate-500 bg-slate-300 p-2 shadow-inner" aria-label="Plan de la salle vu du dessus">
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(105px, 1fr))`, minWidth: layout.columns * 108 }}>
        {Array.from({ length: layout.columns * layout.rows }, (_, i) => {
          const x = i % layout.columns + 1, y = Math.floor(i / layout.columns) + 1
          const key = cellKey(x, y)
          const tile = tiles.get(key)
          const machine = tile?.kind === 'incubator' ? byId.get(tile.machine_id) : undefined
          const tileLabel = machine ? `Inc. ${machine.number}` : tile?.kind === 'door' ? 'Porte' : tile?.kind === 'aisle' ? 'Couloir' : 'Vide'
          if (draft) return <button key={key} type="button" onClick={() => setPoint({ x, y })} disabled={busy}
            aria-label={`Case ${x} / ${y} : ${tileLabel}`} aria-pressed={point.x === x && point.y === y}
            className={`min-h-20 rounded bg-slate-100 p-2 text-sm ${point.x === x && point.y === y ? 'ring-2 ring-teal-700' : ''}`}>{tileLabel}</button>
          return <div key={key} className={`min-h-20 rounded-md ${tile?.kind === 'aisle' ? 'border border-dashed border-slate-400 bg-slate-100' : 'bg-slate-200/70'}`}>
            {machine && matches(machine) && <MachineCard machine={machine} onOpen={onOpen} />}
            {tile?.kind === 'door' && <div className="flex h-full items-center justify-center border-b-4 border-amber-600 bg-amber-50 text-xs font-semibold">Porte</div>}
            {tile?.kind === 'aisle' && <div className="flex h-full items-center justify-center text-xs text-slate-500">Couloir</div>}
          </div>
        })}
      </div>
    </div>}
    {snapshot?.machines.length === 0 && (
      <div className={layout ? panel : 'grid min-h-40 place-items-center rounded-2xl border-4 border-slate-500 bg-slate-200 p-5 text-center shadow-inner'}>
        Aucun incubateur enregistré. Ajoutez le premier en scannant son code-barres original.
      </div>
    )}
    {unplaced.length > 0 && !draft && <div className={panel}>
      <h3 className="font-semibold">Incubateurs sans emplacement</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{unplaced.map(machine => <MachineCard key={machine.id} machine={machine} onOpen={onOpen} />)}</div>
    </div>}
    {machines.length > 0 && !machines.some(matches) && !draft && <p>Aucun incubateur pour cet état.</p>}
  </section>
}
