'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { createClient } from '@supabase/supabase-js'
import ChariotAllocation from './ChariotAllocation'
import type { TriageState } from '@/lib/chariot-allocation'
import type { ScannerLot } from '@/lib/lot-qr'

const today = () => {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export default function Step2Triage({ lotData }: { lotData: ScannerLot }) {
  const [client, setClient] = useState<ReturnType<typeof createClient> | null>(null)
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [connectionError, setConnectionError] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [state, setState] = useState<TriageState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [date, setDate] = useState(today)
  const [casse, setCasse] = useState('0')
  const [jete, setJete] = useState('0')
  const received = lotData.oeufs_entiers ?? lotData.accepted_qty ?? 0
  const net = received - Number(casse) - Number(jete)
  const format = (qty: number) => qty.toLocaleString('fr-FR')

  useEffect(() => {
    const controller = new AbortController()
    setCheckingSession(true)
    setConnectionError('')
    async function connect() {
      try {
        const res = await fetch('/api/triage/session-config', { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) throw new Error()
        const { url, publicKey } = await res.json()
        if (!controller.signal.aborted) setClient(createClient(url, publicKey))
      } catch {
        if (controller.signal.aborted) return
        setConnectionError('Connexion Hatchery indisponible. Réessayez.')
        setCheckingSession(false)
      }
    }
    void connect()
    return () => controller.abort()
  }, [connectionAttempt])

  useEffect(() => {
    if (!client) return
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setToken(session?.access_token ?? null)
      setCheckingSession(false)
    })
    return () => subscription.unsubscribe()
  }, [client])

  async function request<T>(body?: Record<string, unknown>): Promise<T> {
    const res = await fetch(body ? '/api/triage' : `/api/triage?lotId=${lotData.id}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify({ ...body, lotId: lotData.id }) : undefined,
      cache: 'no-store',
    })
    const result = await res.json()
    if (!res.ok) {
      if (res.status === 401) void client?.auth.signOut({ scope: 'local' })
      throw new Error(result.error || 'Impossible de joindre Hatchery.')
    }
    return result
  }

  useEffect(() => {
    if (!token) return
    let active = true
    setError('')
    request<TriageState>().then(result => {
      if (active) setState(result)
    }).catch(err => {
      if (active) setError(err.message)
    })
    return () => { active = false }
  }, [token, lotData.id])

  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (!client) return
    setBusy(true)
    setError('')
    try {
      const { error } = await client.auth.signInWithPassword({ email, password })
      if (error) throw new Error('Connexion impossible. Vérifiez vos identifiants Hatchery.')
      setPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      setState(await request<TriageState>({
        ...values, action: 'save', casse: Number(casse), jete: Number(jete),
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  if (token && state?.triage) {
    return <ChariotAllocation state={state} setState={setState} request={request} lot={lotData} />
  }

  return (
    <section className="space-y-5 rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold">Triage OAC</h2>
      {checkingSession && <p role="status">Vérification de la session…</p>}
      {!checkingSession && connectionError && (
        <div className="space-y-2">
          <p role="alert">{connectionError}</p>
          <button type="button" className="font-semibold text-indigo-700"
            onClick={() => setConnectionAttempt(attempt => attempt + 1)}>Réessayer</button>
        </div>
      )}
      {!checkingSession && client && !token && (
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
          <button className="w-full rounded-lg bg-indigo-700 p-3 font-semibold text-white" disabled={busy}>
            Se connecter
          </button>
        </form>
      )}
      {token && !state && !error && <p role="status">Recherche du triage…</p>}
      {token && !state && error && (
        <button type="button" className="font-semibold text-indigo-700" onClick={async () => {
          setError('')
          try { setState(await request<TriageState>()) }
          catch (err) { setError(err instanceof Error ? err.message : 'Chargement impossible.') }
        }}>Réessayer</button>
      )}
      {token && state && (
        <>
          <div className="rounded-xl bg-slate-100 p-4">
            <h3 className="mb-3 font-semibold">Réception identifiée</h3>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <dt>Lot</dt><dd className="font-semibold">{lotData.code_rotation || lotData.rotation_code || '—'}</dd>
              <dt>Bon de réception</dt><dd className="font-semibold">{lotData.bon_reception_no}</dd>
              <dt>Bon d'intégré</dt><dd className="font-semibold">{lotData.bon_integre_no || '—'}</dd>
              <dt>Date de réception</dt><dd className="font-semibold">{lotData.reception_date.split('-').reverse().join('/')}</dd>
              <dt>Quantité réceptionnée</dt><dd className="font-semibold">{format(received)} OAC</dd>
            </dl>
          </div>
          <form onSubmit={save} className="space-y-3">
            <h3 className="font-semibold">Informations de triage</h3>
            <fieldset disabled={busy} className="grid grid-cols-2 gap-3 text-sm">
              <label>N° Bon de triage
                <input className="mt-1 w-full rounded-lg border p-2" name="bon_triage" required maxLength={120} />
              </label>
              <label>Date de triage
                <input className="mt-1 w-full rounded-lg border p-2" name="triage_date" required
                  type="date" min={lotData.reception_date} value={date} onChange={event => setDate(event.target.value)} />
              </label>
              <label>N° Bon de mouvement
                <input className="mt-1 w-full rounded-lg border p-2" name="bon_mouvement" maxLength={120} />
              </label>
              <label>Responsable
                <input className="mt-1 w-full rounded-lg border p-2" name="responsable"
                  defaultValue={lotData.responsable ?? ''} required maxLength={120} />
              </label>
              <label>Œufs cassés
                <input className="mt-1 w-full rounded-lg border p-2" type="number" min="0" max={received}
                  value={casse} onChange={event => setCasse(event.target.value)} />
              </label>
              <label>Œufs jetés
                <input className="mt-1 w-full rounded-lg border p-2" type="number" min="0" max={received}
                  value={jete} onChange={event => setJete(event.target.value)} />
              </label>
            </fieldset>
            <div className="rounded-xl bg-indigo-50 p-4">
              <p className="text-sm">Quantité nette après triage</p>
              <output className="text-2xl font-bold tabular-nums">{net >= 0 ? `${format(net)} OAC` : '—'}</output>
              {net < 0 && <p role="alert">Les pertes dépassent la quantité réceptionnée.</p>}
            </div>
            <button className="w-full rounded-lg bg-indigo-700 p-3 font-semibold text-white disabled:opacity-50"
              disabled={busy || net < 0}>{busy ? 'Enregistrement…' : 'Enregistrer le triage'}</button>
          </form>
        </>
      )}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
    </section>
  )
}
