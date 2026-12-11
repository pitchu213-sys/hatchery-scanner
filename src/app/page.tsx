'use client'

import { useRef, useState } from 'react'
import { ArrowLeftIcon, ClipboardDocumentListIcon, QrCodeIcon } from '@heroicons/react/24/outline'
import CameraScanner from '@/components/CameraScanner'
import Step1Reception from '@/components/steps/Step1Reception'
import Step2Triage from '@/components/steps/Step2Triage'
import type { ScannerLot } from '@/lib/lot-qr'

export default function HomePage() {
  const [view, setView] = useState<'home' | 'scan' | 'reception' | 'triage'>('home')
  const [lot, setLot] = useState<ScannerLot | null>(null)
  const [message, setMessage] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const lookup = useRef<AbortController | null>(null)

  function navigate(next: 'home' | 'scan' | 'reception') {
    lookup.current?.abort()
    lookup.current = null
    setLookingUp(false)
    setMessage('')
    setLot(null)
    setView(next)
  }

  async function handleScan(value: string) {
    if (lookup.current) return

    const code = value.trim()
    if (/^CH-/i.test(code)) {
      setMessage('QR de chariot détecté. Le suivi des chariots sera disponible à la prochaine étape.')
      return
    }
    if (!/^LOT-.+/i.test(code)) {
      setMessage('QR code inconnu. Scannez une étiquette Hatchery.')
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
            <button type="button" onClick={() => navigate(view === 'triage' ? 'scan' : 'home')}
              aria-label={view === 'triage' ? 'Revenir au scanner' : 'Revenir à l’accueil'}
              className="rounded-lg p-2 hover:bg-slate-800">
              <ArrowLeftIcon className="h-5 w-5" />
            </button>
          )}
          <h1 className="text-lg font-bold">Hatchery Scanner</h1>
        </div>
      </header>

      <div className="mx-auto max-w-md space-y-4 px-4 py-6">
        {view === 'home' && (
          <>
            <button type="button" onClick={() => navigate('scan')}
              className="flex w-full items-center gap-4 rounded-2xl bg-indigo-700 px-5 py-6 text-left text-lg font-bold text-white shadow-sm hover:bg-indigo-800">
              <QrCodeIcon className="h-8 w-8 shrink-0" />
              Scanner un QR code
            </button>
            <button type="button" onClick={() => navigate('reception')}
              className="flex w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-6 text-left text-lg font-bold shadow-sm hover:bg-slate-50">
              <ClipboardDocumentListIcon className="h-8 w-8 shrink-0 text-indigo-700" />
              Entrée réception OAC
            </button>
          </>
        )}

        {view === 'scan' && (
          <>
            <h2 className="text-lg font-bold">Scanner un QR code</h2>
            <div className="overflow-hidden rounded-2xl">
              <CameraScanner onScan={handleScan} qrOnly hint="Cadrez le QR code" />
            </div>
            {lookingUp && <p role="status">Recherche du lot…</p>}
            {message && <p role="status" className="rounded-xl bg-white p-4">{message}</p>}
          </>
        )}

        {view === 'reception' && <Step1Reception />}
        {view === 'triage' && lot && <Step2Triage lotData={lot} />}
      </div>
    </main>
  )
}
