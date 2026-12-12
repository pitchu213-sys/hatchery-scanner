'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import CameraScanner from '@/components/CameraScanner'
import ChariotRack, { ReceptionComposition } from '@/components/ChariotRack'
import IncubatorMap from '@/components/IncubatorMap'
import { rackReceptions } from '@/lib/chariot-visual'
import { useScannerSession } from '@/lib/scanner-session'
import { requestIncubator, type IncubatorPosition, type ScannedEquipment } from '@/lib/scanner-incubator'
import { loadStorage, type StockChariot } from '@/lib/scanner-storage'

const primary = 'rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50'
const secondary = 'rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold disabled:opacity-50'
const input = 'mt-1 block w-full rounded-lg border border-slate-300 p-2'
const panel = 'space-y-3 rounded-2xl bg-white p-4 shadow-sm'
const fmt = (n: number) => n.toLocaleString('fr-FR')
const date = (s: string) => s.split('-').reverse().join('/')
const cycleLabels = { loading: 'En chargement', incubating: 'En incubation', transferring: 'En transfert' }

export default function IncubatorRoom({ barcode, registerOnUnknown = false, onChariot, onUnknownChariot }: {
  barcode: string
  registerOnUnknown?: boolean
  onChariot: () => void
  onUnknownChariot: () => void
}) {
  const { client, token, checking, error: connectionError, retry } = useScannerSession()
  const [equipment, setEquipment] = useState<ScannedEquipment | null>(null)
  const [register, setRegister] = useState(registerOnUnknown)
  const [plan, setPlan] = useState('')
  const [scanCart, setScanCart] = useState(false)
  const [cart, setCart] = useState<{ value: StockChariot; barcode: string } | null>(null)
  const [slot, setSlot] = useState<string | null>(null)
  const [detail, setDetail] = useState<IncubatorPosition | null>(null)
  const [summary, setSummary] = useState(false)
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const active = useRef(false)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    requestIncubator(token, barcode, undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setEquipment(data) })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [token, barcode, refresh])

  useEffect(() => { if (equipment?.kind === 'chariot') onChariot() }, [equipment, onChariot])

  async function run(action: () => Promise<void>) {
    if (active.current) return
    active.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (err) { setError(err instanceof Error ? err.message : 'Opération impossible.') }
    finally { active.current = false; setBusy(false) }
  }

  async function update(action: Record<string, unknown>) {
    if (!token) throw new Error('Reconnectez-vous à Hatchery.')
    const result = await requestIncubator(token, barcode, action)
    if (result.kind !== 'incubator') throw new Error('Incubateur introuvable.')
    setEquipment(result)
    return result
  }

  function registerMachine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    void run(async () => {
      await update({ ...values, action: 'register', maxOac: Number(values.maxOac), slotCount: Number(values.slotCount) })
      setNotice('Incubateur enregistré.')
    })
  }

  function identifyCart(cartBarcode: string, docId: string) {
    void run(async () => {
      if (!token) return
      setScanCart(false)
      const stock = await loadStorage(token, { barcode: cartBarcode })
      if (!stock.plans?.some(item => item.id === docId)) {
        throw new Error('Le contenu du chariot ne correspond pas à ce bon d’incubation.')
      }
      setDetail(null)
      setCart({ value: stock.chariots[0], barcode: cartBarcode })
      setSlot(null)
    })
  }

  if (checking) return <p role="status">Vérification de la session…</p>
  if (!token) return <section className={panel}>
    <h2 className="text-lg font-bold">Accès Hatchery</h2>
    {connectionError ? <><p role="alert">{connectionError}</p><button className={secondary} onClick={retry}>Réessayer</button></>
      : <form className="space-y-3" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void run(async () => {
          const result = await client?.auth.signInWithPassword({
            email: String(fields.get('email')), password: String(fields.get('password')),
          })
          if (!result || result.error) throw new Error('Vérifiez vos identifiants Hatchery.')
        })
      }}>
        <p>Connectez-vous avec votre compte Hatchery App.</p>
        <label>Email<input name="email" className={input} type="email" autoComplete="username" required /></label>
        <label>Mot de passe<input name="password" className={input} type="password" autoComplete="current-password" required /></label>
        <button className={primary} disabled={busy}>Se connecter</button>
      </form>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </section>

  if (!equipment || equipment.kind === 'chariot') return <div className={panel}>
    {error ? <><p role="alert">{error}</p><button className={secondary} onClick={() => { setError(''); setRefresh(n => n + 1) }}>Réessayer</button></>
      : <p role="status">Recherche de l’équipement…</p>}
  </div>

  if (equipment.kind === 'unknown') return <section className={panel}>
    <h2 className="text-lg font-bold">{register ? 'Nouvel incubateur' : 'Équipement non enregistré'}</h2>
    <div className="rounded-lg bg-teal-50 p-3"><p className="text-sm">Code-barres original</p><strong className="break-all">{barcode}</strong></div>
    {register ? <form className="space-y-3" onSubmit={registerMachine}>
      <label>N° Incubateur<input className={input} name="number" list="hatchery-incubators" required maxLength={120} /></label>
      <datalist id="hatchery-incubators">{equipment.numbers.map(number => <option key={number} value={number} />)}</datalist>
      {equipment.numbers.length > 0 && <p className="text-xs text-slate-600">Sélectionnez le numéro Hatchery App s’il existe déjà.</p>}
      <label>Type d’incubateur<input className={input} name="machineType" list="incubator-types" required maxLength={120} defaultValue="BioStreamer" /></label>
      <datalist id="incubator-types"><option value="BioStreamer" /><option value="Vision" /></datalist>
      <label>Capacité maximale OAC<input className={input} name="maxOac" type="number" min="1" max="1000000" defaultValue="57600" required /></label>
      <label>Nombre de chariots<input className={input} name="slotCount" type="number" min="1" max="128" defaultValue="12" required /></label>
      <label>Type de chargement<select className={input} name="loadingType"><option value="single">Single Stage</option><option value="multi">Multi Stage</option></select></label>
      <button className={primary} disabled={busy}>Enregistrer l’incubateur</button>
    </form> : <div className="flex flex-wrap gap-2">
      <button className={primary} onClick={() => setRegister(true)}>Enregistrer un incubateur</button>
      <button className={secondary} onClick={onUnknownChariot}>C’est un chariot</button>
    </div>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </section>

  const { machine, cycles, positions, plans } = equipment
  const total = positions.reduce((sum, position) => sum + position.oac, 0)
  const selectedPlan = plans.find(item => item.id === plan) ?? (plans.length === 1 ? plans[0] : undefined)
  const selectedDoc = selectedPlan?.id ?? ''
  const loadingCycle = cycles.find(item => item.status === 'loading' && item.doc_id === selectedDoc)
  const running = cycles.filter(item => item.started_at)
  const status = machine.availability === 'cleaning' ? 'En nettoyage'
    : cycles.some(item => item.status === 'transferring') ? 'En transfert'
    : cycles.some(item => item.status === 'loading') ? 'En chargement'
    : running.length ? 'En incubation' : machine.availability === 'available' ? 'Disponible' : 'Vide'
  const canLoad = machine.availability === 'available' && !cycles.some(item => item.status === 'transferring')
    && (machine.loading_type === 'multi' || !cycles.some(item => item.doc_id !== selectedDoc))
  const cargo = positions.filter(item => item.cycle_id === loadingCycle?.id)
  const cycleOac = cargo.reduce((sum, item) => sum + item.oac, 0)
  const underfilled = cycleOac < machine.max_oac || cargo.length < machine.slot_count
  const detailCycle = cycles.find(item => item.id === detail?.cycle_id)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

  function transition(name: string, cycleId?: string) {
    return run(async () => {
      await update({ action: name, cycleId, partial, zone })
      setSummary(false)
      setPartial(false)
      setDetail(null)
      setNotice(name === 'start' ? 'Début de l’incubation enregistré.' : 'État de l’incubateur enregistré.')
    })
  }

  return <section className="space-y-4">
    <div className="space-y-3 rounded-2xl bg-slate-900 p-4 text-white">
      <h2 className="text-xl font-bold">Incubateur {machine.number}</h2>
      <p>{machine.machine_type} · {machine.loading_type === 'single' ? 'Single Stage' : 'Multi Stage'}</p>
      <p className="text-sm">{status}{!positions.length && status === 'Disponible' ? ' · Vide' : ''}</p>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div><dt>OAC présents / capacité</dt><dd className="font-bold">{fmt(total)} / {fmt(machine.max_oac)}</dd></div>
        <div><dt>Chariots / places</dt><dd className="font-bold">{positions.length} / {machine.slot_count}</dd></div>
        <div><dt>Places chariot restantes</dt><dd className="font-bold">{machine.slot_count - positions.length}</dd></div>
        <div><dt>Capacité OAC restante</dt><dd className="font-bold">{fmt(machine.max_oac - total)}</dd></div>
        <div><dt>Remplissage</dt><dd className="font-bold">{Math.round(total / machine.max_oac * 100)} %</dd></div>
      </dl>
      {running.map(cycle => <p key={cycle.id} className="text-sm">Bon {cycle.doc_number || '—'} · début {new Date(cycle.started_at!).toLocaleString('fr-FR')}</p>)}
    </div>
    {(error || notice) && <p role={error ? 'alert' : 'status'} className={`rounded-lg p-3 ${error ? 'bg-red-50 text-red-800' : 'bg-teal-50 text-teal-900'}`}>{error || notice}</p>}
    <div className={panel}>
      <div className="flex justify-between gap-2"><h3 className="font-bold">Plan de l’incubateur</h3>
        <button type="button" className="text-sm font-semibold text-teal-800" disabled={busy} onClick={() => { setError(''); setRefresh(n => n + 1) }}>Actualiser</button></div>
      <IncubatorMap state={equipment} chosen={slot} selectionEnabled={!!cart && !busy} onSelect={setSlot} onView={setDetail} />
      {detail && <div className="space-y-3 border-t pt-3">
        <h4 className="font-bold">{detail.number} · {detail.slot} · {fmt(detail.oac)} OAC</h4>
        <button type="button" className="text-sm text-teal-800" onClick={() => setDetail(null)}>Fermer le détail</button>
        <ChariotRack contents={detail.contents} dimensions={detail} />
        <ReceptionComposition contents={detail.contents} asOf={detailCycle?.started_date ? new Date(`${detailCycle.started_date}T12:00:00`) : undefined} />
      </div>}
    </div>
    {plans.length > 0 && <div className={panel}>
      <label>Bon d’incubation
        <select className={input} value={selectedDoc} disabled={busy} onChange={event => {
          setPlan(event.target.value); setScanCart(false); setCart(null); setSlot(null); setSummary(false); setPartial(false)
        }}>
          <option value="">Choisir le bon préparé</option>
          {plans.map(item => <option value={item.id} key={item.id}>{item.doc_number || 'Bon'} · {date(item.date_incubation)}</option>)}
        </select>
      </label>
      {selectedDoc && canLoad && !summary && <button className={primary} type="button" disabled={busy} onClick={() => { setError(''); setCart(null); setSlot(null); setScanCart(!scanCart) }}>
        {scanCart ? 'Annuler le scan' : 'Scanner un chariot'}
      </button>}
      {scanCart && <CameraScanner barcodeOnly onScan={value => identifyCart(value, selectedDoc)} hint="Code-barres original du chariot" />}
      {cart && <div className="space-y-2 rounded-lg bg-slate-50 p-3">
        <h4 className="font-bold">{cart.value.number} · {fmt(cart.value.quantity)} OAC</h4>
        <ReceptionComposition contents={cart.value.contents} />
        <label>Emplacement physique<select className={input} value={slot ?? ''} onChange={event => setSlot(event.target.value || null)}>
          <option value="">Choisir un emplacement libre</option>
          {equipment.slots.filter(code => !positions.some(item => item.slot === code)).map(code => <option key={code}>{code}</option>)}
        </select></label>
        <button className={primary} type="button" disabled={busy || !slot || !canLoad} onClick={() => void run(async () => {
          await update({ action: 'load', cartBarcode: cart.barcode, docId: selectedDoc, slot })
          setPlan(selectedDoc); setCart(null); setSlot(null); setNotice('Chariot placé et retiré du stockage.')
        })}>Confirmer l’emplacement</button>
      </div>}
      {loadingCycle && !cart && !scanCart && !summary && <button className={secondary} type="button" disabled={busy} onClick={() => setSummary(true)}>Valider la mise en incubation</button>}
    </div>}
    {summary && loadingCycle && <div className={panel}>
      <h3 className="font-bold">Confirmer le début de l’incubation</h3>
      <p>Incubateur {machine.number} · Bon {loadingCycle.doc_number || '—'}</p>
      <p>{cargo.length} chariot(s) · {fmt(cycleOac)} OAC · {Math.round(cycleOac / machine.max_oac * 100)} %</p>
      <p>Début : {new Date().toLocaleString('fr-FR')} ({zone}).</p>
      <ul className="space-y-1 text-sm">{rackReceptions(cargo.flatMap(item => item.contents)).map(item =>
        <li key={item.lot_id}>{item.lot} · {item.reception} · {fmt(item.quantity)} OAC</li>)}</ul>
      {underfilled && <label className="block rounded-lg bg-amber-50 p-3 text-amber-900">
        <input type="checkbox" className="mr-2" checked={partial} onChange={event => setPartial(event.target.checked)} />
        Confirmer le démarrage avec une charge partielle.
      </label>}
      <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy || (underfilled && !partial)} onClick={() => void transition('start', loadingCycle.id)}>Démarrer l’incubation</button>
        <button className={secondary} disabled={busy} onClick={() => setSummary(false)}>Annuler</button></div>
    </div>}
    {running.length > 0 && <div className={panel}>
      {running.map(item => <div key={item.id} className="space-y-2">
        <h3 className="font-bold">Bon {item.doc_number || '—'} · {cycleLabels[item.status]}</h3>
        <p className="text-sm">Mirage {item.date_mirage && date(item.date_mirage)} · Transfert {item.date_transfert && date(item.date_transfert)} · Éclosion {item.date_eclosion && date(item.date_eclosion)}</p>
        {item.status === 'incubating' && <button className={secondary} disabled={busy} onClick={() => void transition('transfer', item.id)}>Commencer le transfert</button>}
        {item.status === 'transferring' && <button className={secondary} disabled={busy} onClick={() => void transition('finish', item.id)}>Confirmer que les chariots ont été vidés et retirés</button>}
      </div>)}
    </div>}
    {cycles.length === 0 && <button className={secondary} disabled={busy} onClick={() => void transition(machine.availability === 'cleaning' ? 'available' : 'cleaning')}>
      {machine.availability === 'cleaning' ? 'Terminer le nettoyage' : 'Mettre en nettoyage'}
    </button>}
  </section>
}
