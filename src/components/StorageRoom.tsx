'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArchiveBoxIcon, ArrowLeftIcon, QrCodeIcon } from '@heroicons/react/24/outline'
import {
  chariotCapacity, describePlateaux, filterStock, loadStorage, storageDays,
  type IncubationPlan, type StockChariot, type StockFilter, type StorageSnapshot,
} from '@/lib/scanner-storage'
import { useScannerSession } from '@/lib/scanner-session'

const format = (value: number) => value.toLocaleString('fr-FR')
const dateLabel = (value: string) => value.split('-').reverse().join('/')
const action = 'rounded-xl bg-teal-700 px-4 py-3 font-semibold text-white disabled:opacity-50'
const filters: { value: StockFilter; label: string }[] = [
  { value: 'all', label: 'Tous' }, { value: 'complete', label: 'Complets' },
  { value: 'incomplete', label: 'Incomplets' },
]

export function StorageTotals({ stock }: { stock: StorageSnapshot }) {
  return (
    <dl className="grid grid-cols-2 gap-2">
      <div className="rounded-xl bg-slate-100 px-3 py-2">
        <dt className="text-xs text-slate-600">Chariots en stock</dt>
        <dd className="text-xl font-bold tabular-nums">{format(stock.count)}</dd>
      </div>
      <div className="rounded-xl bg-teal-50 px-3 py-2">
        <dt className="text-xs text-teal-800">OAC en stock</dt>
        <dd className="text-xl font-bold tabular-nums text-teal-900">{format(stock.quantity)}</dd>
      </div>
    </dl>
  )
}

const trayColors = {
  full: 'bg-emerald-700 text-white',
  partial: 'bg-emerald-200 text-emerald-950',
  mixed: 'bg-violet-600 text-white',
  empty: 'bg-slate-200 text-slate-700',
}
const trayLabels = { full: 'Plein', partial: 'À compléter', mixed: 'Mixte', empty: 'Vide' }

function TrayMap({ chariot, compact = false }: { chariot: StockChariot; compact?: boolean }) {
  const { front, rear } = describePlateaux(chariot)
  return (
    <div className={compact ? 'mx-auto grid w-16 grid-cols-2 gap-1 rounded border border-slate-300 bg-slate-100 p-1' : 'grid grid-cols-2 gap-3'}>
      {[{ side: 'Avant', trays: front }, { side: 'Arrière', trays: rear }].map(({ side, trays }) => (
        <div key={side}>
          {!compact && <h4 className="mb-1 text-sm font-semibold">{side}</h4>}
          <ol className={compact ? 'grid gap-px' : 'grid gap-1'} aria-hidden={compact || undefined}>
            {trays.map(tray => (
              <li key={tray.position} className={compact ? `h-0.5 rounded-sm ${trayColors[tray.state]}`
                : `rounded px-2 py-1 text-xs ${trayColors[tray.state]}`}>
                {!compact && (
                  <>
                    <p className="flex justify-between gap-1 font-semibold">
                      <span>{((tray.position - 1) % 16) + 1} · {trayLabels[tray.state]}</span>
                      <span>{tray.quantity}</span>
                    </p>
                    {tray.contents.map(item => <p key={item.lot_id} className="break-words">
                      {item.lot} · {item.reception} · {item.quantity} OAC
                    </p>)}
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  )
}

export default function StorageRoom({ barcode, onScan }: { barcode?: string; onScan: () => void }) {
  const { client, token, checking, error: connectionError, retry } = useScannerSession()
  const [stock, setStock] = useState<StorageSnapshot | null>(null)
  const [filter, setFilter] = useState<StockFilter>('all')
  const [selected, setSelected] = useState<StockChariot | null>(null)
  const [planId, setPlanId] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    setError('')
    loadStorage(token, { barcode, signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      setStock(data)
      if (barcode) {
        setSelected(data.chariots[0] ?? null)
        setPlanId(data.plans?.length === 1 ? data.plans[0].id : '')
      }
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message)
    })
    return () => controller.abort()
  }, [token, barcode, reload])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client) return
    setBusy(true)
    setError('')
    try {
      const result = await client.auth.signInWithPassword({ email, password })
      if (result.error) throw new Error()
      setPassword('')
    } catch {
      setError('Connexion impossible. Vérifiez vos identifiants Hatchery.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmIncubation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !token || !barcode || !planId) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/storage', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode, loadId: selected.load_id, docId: planId }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Confirmation impossible.')
      setConfirmed(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation impossible.')
    } finally {
      setBusy(false)
    }
  }

  if (checking || (token && !stock && !error)) return <p role="status">Chargement du stockage…</p>

  if (!token) return (
    <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">Salle de stockage</h2>
      {connectionError ? (
        <>
          <p role="alert">{connectionError}</p>
          <button type="button" className={action} onClick={retry}>Réessayer</button>
        </>
      ) : client && (
        <form className="space-y-3" onSubmit={signIn}>
          <p>Connectez-vous avec votre compte Hatchery App.</p>
          <label className="block">Email
            <input className="mt-1 w-full rounded-lg border p-2" required type="email"
              autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} />
          </label>
          <label className="block">Mot de passe
            <input className="mt-1 w-full rounded-lg border p-2" required type="password"
              autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
          </label>
          <button className={action} disabled={busy}>Se connecter</button>
        </form>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </section>
  )

  if (confirmed) return (
    <div role="status" className="rounded-2xl bg-teal-50 p-5 font-semibold text-teal-900">
      Mise en incubation confirmée. Le chariot {selected?.number} est sorti du stockage.
    </div>
  )

  const chariots = stock ? filterStock(stock.chariots, filter) : []
  const plans = stock?.plans ?? []

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Salle de stockage</h2>
        {!barcode && (
          <button type="button" onClick={onScan} className="flex items-center gap-1 rounded-lg bg-white px-2 py-2 text-sm font-semibold text-teal-800">
            <QrCodeIcon className="h-5 w-5" /> Scanner
          </button>
        )}
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {!stock && !barcode && (
        <button type="button" className={action} onClick={() => { setError(''); setReload(count => count + 1) }}>Réessayer</button>
      )}
      {stock && !selected && (
        <>
          <StorageTotals stock={stock} />
          <div className="flex flex-wrap gap-2" aria-label="Filtrer les chariots">
            {filters.map(item => (
              <button key={item.value} type="button" aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${filter === item.value ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}>
                {item.label}
              </button>
            ))}
          </div>
          {chariots.length > 0 && <p className="text-sm text-slate-600">Priorité : réception la plus ancienne</p>}
          <div className="grid grid-cols-2 gap-2">
            {chariots.map(chariot => (
              <button type="button" key={chariot.load_id} onClick={() => setSelected(chariot)}
                className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-teal-600">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <strong className="break-all text-sm">{chariot.number}</strong>
                  <span className={`rounded px-1 text-xs ${chariot.oldest_reception === stock.chariots[0].oldest_reception
                    ? 'bg-orange-100 font-semibold text-orange-800' : 'text-slate-600'}`}>
                    J+{storageDays(chariot.oldest_reception)}
                  </span>
                </div>
                <TrayMap chariot={chariot} compact />
                <p className="break-words text-center text-xs text-slate-600">{chariot.lots.join(' / ')}</p>
                <p className="text-center text-sm font-bold">{format(chariot.quantity)} OAC</p>
                <progress className="h-1.5 w-full accent-teal-700" value={chariot.quantity} max={chariotCapacity}
                  aria-label="Taux de remplissage" />
                <div className="text-center text-xs text-slate-600">{dateLabel(chariot.oldest_reception)}</div>
                <div className="text-center text-xs font-semibold text-teal-800">{chariot.quantity === chariotCapacity ? 'Complet' : 'Incomplet'}</div>
              </button>
            ))}
          </div>
          {chariots.length === 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-white p-4 text-sm text-slate-600">
              <ArchiveBoxIcon className="h-6 w-6" />
              {stock.count === 0 ? 'Aucun chariot en stock.' : 'Aucun chariot pour ce filtre.'}
            </div>
          )}
        </>
      )}
      {selected && (
        <div className="space-y-4 rounded-2xl bg-white p-4 shadow-sm">
          {!barcode && <button type="button" className="flex items-center gap-2 text-sm font-semibold text-teal-800" onClick={() => setSelected(null)}>
            <ArrowLeftIcon className="h-4 w-4" /> Tous les chariots
          </button>}
          <div>
            <h3 className="text-lg font-bold">{selected.number}</h3>
            <p className="text-sm text-slate-600">{selected.lots.join(' / ')} · {dateLabel(selected.oldest_reception)} · J+{storageDays(selected.oldest_reception)}</p>
          </div>
          <p className="text-sm"><strong>{format(selected.quantity)} OAC</strong> · {Math.round(selected.quantity / chariotCapacity * 100)} % · {format(chariotCapacity - selected.quantity)} places libres</p>
          {barcode ? (
            <form onSubmit={confirmIncubation} className="space-y-2 rounded-xl bg-teal-50 p-3">
              <h4 className="font-semibold">Mise en incubation</h4>
              {plans.length > 0 ? (
                <>
                  <label className="block text-sm">Bon d’incubation
                    <select value={planId} onChange={event => setPlanId(event.target.value)} required disabled={busy}
                      className="mt-1 w-full rounded-lg border bg-white p-2">
                      <option value="">Choisir le bon préparé</option>
                      {plans.map((plan: IncubationPlan) => <option key={plan.id} value={plan.id}>
                        {plan.doc_number || 'Bon'} · {dateLabel(plan.date_incubation)}{plan.machine ? ` · ${plan.machine}` : ''}
                      </option>)}
                    </select>
                  </label>
                  <button className={action} disabled={busy || !planId}>Confirmer la mise en incubation</button>
                </>
              ) : <p className="text-sm">Aucun bon préparé dans Hatchery App ne correspond au numéro et au contenu de ce chariot.</p>}
              {(!plans.length || error) && (
                <button type="button" disabled={busy} className="text-sm font-semibold text-teal-800"
                  onClick={() => setReload(count => count + 1)}>Actualiser les bons</button>
              )}
            </form>
          ) : <button type="button" className={action} onClick={onScan}>Scanner pour mettre en incubation</button>}
          <h4 className="font-semibold">Composition des plateaux</h4>
          <TrayMap chariot={selected} />
        </div>
      )}
    </section>
  )
}
