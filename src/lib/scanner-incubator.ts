import type { IncubationPlan, StockChariot } from './scanner-storage'

export interface IncubatorCycle {
  id: string
  doc_id: string
  doc_number: string | null
  status: 'loading' | 'incubating' | 'transferring'
  started_at: string | null
  started_date: string | null
  date_mirage: string | null
  date_transfert: string | null
  date_eclosion: string | null
}

export interface IncubatorPosition extends Omit<StockChariot, 'quantity' | 'lots' | 'oldest_reception'> {
  slot: string
  cycle_id: string
  oac: number
}

export interface IncubatorSnapshot {
  kind: 'incubator'
  machine: {
    number: string
    machine_type: string
    max_oac: number
    slot_count: number
    loading_type: 'single' | 'multi'
    availability: 'available' | 'cleaning'
  }
  slots: string[]
  positions: IncubatorPosition[]
  cycles: IncubatorCycle[]
  plans: IncubationPlan[]
}

export type ScannedEquipment = IncubatorSnapshot | { kind: 'chariot' } | { kind: 'unknown'; numbers: string[] }

export async function requestIncubator(token: string, barcode: string, action?: Record<string, unknown>, signal?: AbortSignal) {
  const url = action ? '/api/incubators' : `/api/incubators?barcode=${encodeURIComponent(barcode)}`
  const response = await fetch(url, {
    method: action ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(action && { 'Content-Type': 'application/json' }) },
    body: action ? JSON.stringify({ ...action, barcode }) : undefined,
    cache: 'no-store',
    signal,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Impossible de joindre Hatchery.')
  return result as ScannedEquipment
}
