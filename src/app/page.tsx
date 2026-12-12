'use client'

import { useEffect, useRef, useState } from 'react'
import { ArchiveBoxIcon, ArrowLeftIcon, BuildingOffice2Icon, ClipboardDocumentListIcon, QrCodeIcon } from '@heroicons/react/24/outline'
import CameraScanner from '@/components/CameraScanner'
import Step1Reception from '@/components/steps/Step1Reception'
import Step2Triage from '@/components/steps/Step2Triage'
import StorageRoom, { StorageTotals } from '@/components/StorageRoom'
import IncubatorRoom from '@/components/IncubatorRoom'
import IncubationRoomPlan from '@/components/IncubationRoomPlan'
import type { ScannerLot } from '@/lib/lot-qr'
import { useScannerSession } from '@/lib/scanner-session'
import { loadStorage, type StorageSnapshot } from '@/lib/scanner-storage'

export default function HomePage() {
  const [view, setView] = useState<'home' | 'scan' | 'reception' | 'triage' | 'storage' | 'equipment' | 'incubation-room'>('home')
  const [lot, setLot] = useState<ScannerLot | null>(null)
  const [storage, setStorage] = useState<StorageSnapshot | null>(null)
  const [barcode, setBarcode] = useState<string>()
  const [fromStock, setFromStock] = useState(false)
  const [roomIntent, setRoomIntent] = useState<'incubator' | 'register' | 'direct' | null>(null)
  const { token } = useScannerSession()
  const [message, setMessage] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const lookup = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!token || view !== 'home') return
    const controller = new AbortController()
    setStorage(null)
    loadStorage(token, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setStorage(result)
    }).catch(() => {})
    return () => controller.abort()
  }, [token, view])

  function navigate(next: 'home' | 'scan' | 'reception' | 'storage' | 'incubation-room') {
    lookup.current?.abort()
    lookup.current = null
    setLookingUp(false)
    setMessage('')
    setLot(null)
    setBarcode(undefined)
    setView(next)
  }

  function back() {
    if (roomIntent && (view === 'equipment' || view === 'scan')) {
      setRoomIntent(null)
      navigate('incubation-room')
    }
    else if (view === 'triage' || view === 'equipment' || (view === 'storage' && barcode)) navigate('scan')
    else if (view === 'scan' && fromStock) navigate('storage')
    else navigate('home')
  }

  async function handleScan(value: string, isQr?: boolean) {
    if (lookup.current) return

    const code = value.trim()
    if (!code) return
    const isLotCode = /^LOT-.+/i.test(code)
    if (fromStock || roomIntent || isQr === false || (isQr === undefined && !isLotCode)) {
      setBarcode(code)
      setView(fromStock ? 'storage' : 'equipment')
      return
    }
    if (!isLotCode) {
      setMessage('QR code de réception inconnu.')
      return
    }

    const controller = new AbortController()
    lookup.current = controller
    setMessage('')
    setLookingUp(true)
    try {
      const res = await fetch(`/api/lots?code=${encodeURIComponent(code)}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      const result = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok) {
        setMessage(result.error || 'Impossible de rechercher ce lot.')
        return
      }
      if (!result.lot) {
        setMessage('Aucun lot trouvé pour ce QR code.')
        return
      }
      if (result.lot.closed_at) {
        setMessage('Ce lot est clôturé.')
        return
      }
      setLot(result.lot)
      setView('triage')
    } catch {
      if (!controller.signal.aborted) {
        setMessage('Impossible de joindre Hatchery. Réessayez.')
      }
    } finally {
      if (lookup.current === controller) {
        lookup.current = null
        setLookingUp(false)
      }
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto flex max-w-md items-center gap-3 px-4 py-4">
          {view !== 'home' && (
            <button type="button" onClick={back} aria-label="Retour"
              className="rounded-lg p-2 hover:bg-slate-800">
              <ArrowLeftIcon className="h-5 w-5" />
            </button>
          )}
          <div>
            <h1 className="text-lg font-bold">Hatchery Scanner</h1>
            {view === 'home' && token && storage?.hatchery && <p className="text-xs text-slate-300">{storage.hatchery}</p>}
          </div>
        </div>
      </header>

      <div className={`mx-auto ${view === 'incubation-room' ? 'max-w-5xl' : view === 'equipment' ? 'max-w-3xl' : 'max-w-md'} space-y-4 px-4 py-6`}>
        {view === 'home' && (
          <>
            <button type="button" onClick={() => { setRoomIntent(null); setFromStock(false); navigate('scan') }}
              className="flex w-full items-center gap-4 rounded-2xl bg-indigo-700 px-5 py-6 text-left text-lg font-bold text-white shadow-sm hover:bg-indigo-800">
              <QrCodeIcon className="h-8 w-8 shrink-0" />
              <span>Scanner <span className="block text-sm font-normal text-indigo-100">QR Code / Code-barres</span></span>
            </button>
            <button type="button" onClick={() => navigate('reception')}
              className="flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-6 text-left text-lg font-bold shadow-sm hover:bg-slate-50">
              <ClipboardDocumentListIcon className="h-8 w-8 shrink-0 text-indigo-700" />
              <span>Entrée réception OAC <span className="block text-sm font-normal text-slate-600">Nouvelle réception</span></span>
            </button>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <button type="button" onClick={() => navigate('storage')}
                className="flex w-full items-center gap-4 rounded-xl p-1 text-left text-lg font-bold hover:bg-slate-50">
                <ArchiveBoxIcon className="h-8 w-8 shrink-0 text-teal-700" />
                <span>Salle de stockage <span className="block text-sm font-normal text-slate-600">Chariots disponibles</span></span>
              </button>
              {token && storage && <div className="mt-3"><StorageTotals stock={storage} /></div>}
            </div>
            <button type="button" onClick={() => { setRoomIntent(null); navigate('incubation-room') }}
              className="flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-5 text-left text-lg font-bold shadow-sm hover:bg-slate-50">
              <BuildingOffice2Icon className="h-8 w-8 shrink-0 text-teal-700" />
              <span>Salle d’incubation <span className="block text-sm font-normal text-slate-600">Plan et chargement des incubateurs</span></span>
            </button>
            {token && storage && <p className="text-sm text-slate-600">Synchronisé avec Hatchery App</p>}
          </>
        )}

        {view === 'scan' && (
          <>
            <h2 className="text-lg font-bold">{roomIntent ? 'Scanner le code-barres de l’incubateur' : fromStock ? 'Scanner le code-barres du chariot' : 'Scanner'}</h2>
            <div className="overflow-hidden rounded-2xl">
              <CameraScanner onScan={handleScan} barcodeOnly={fromStock || !!roomIntent}
                hint={roomIntent ? 'Cadrez le code-barres original de l’incubateur' : fromStock ? 'Cadrez le code-barres du chariot' : 'Cadrez le QR code ou le code-barres'}
                allowManualInput={false} />
            </div>
            {lookingUp && <p role="status">Recherche du lot…</p>}
            {message && <p role="status" className="rounded-xl bg-white p-4">{message}</p>}
          </>
        )}

        {view === 'reception' && <Step1Reception />}
        {view === 'triage' && lot && <Step2Triage lotData={lot} />}
        {view === 'incubation-room' && <IncubationRoomPlan
          onOpen={code => { setRoomIntent('direct'); setFromStock(false); setBarcode(code); setView('equipment') }}
          onScan={intent => { setRoomIntent(intent); setFromStock(false); navigate('scan') }} />}
        {view === 'equipment' && barcode && <IncubatorRoom barcode={barcode} registerOnUnknown={roomIntent === 'register'} onChariot={() => {
          if (!roomIntent) { setView('storage'); return }
          setMessage('Ce code-barres appartient à un chariot. Scannez celui de l’incubateur.')
          setView('scan')
        }}
          onUnknownChariot={() => { setMessage('Pour associer un chariot, scannez le QR de réception puis ouvrez l’affectation.'); setView('scan') }} />}
        {view === 'storage' && <StorageRoom key={barcode ?? 'list'} barcode={barcode}
          onScan={() => { setRoomIntent(null); setFromStock(true); navigate('scan') }}
          onScanIncubator={() => { setRoomIntent(null); setFromStock(false); navigate('scan') }} />}
      </div>
    </main>
  )
}
