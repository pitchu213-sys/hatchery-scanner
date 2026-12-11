import { plateauCapacity, plateauCount, type PlateauContent } from './chariot-allocation'

export const chariotCapacity = plateauCapacity * plateauCount

export interface StockChariot {
  load_id: string
  number: string
  quantity: number
  oldest_reception: string
  lots: string[]
  contents: (PlateauContent & { lot: string; reception_date: string })[]
}

export interface IncubationPlan {
  id: string
  doc_number: string | null
  date_incubation: string
  machine: string | null
}

export interface StorageSnapshot {
  hatchery: string | null
  count: number
  quantity: number
  chariots: StockChariot[]
  plans?: IncubationPlan[]
}

export type StockFilter = 'all' | 'complete' | 'incomplete'

export function filterStock(chariots: StockChariot[], filter: StockFilter) {
  return chariots.filter(chariot => filter === 'all'
    || (filter === 'complete' ? chariot.quantity === chariotCapacity : chariot.quantity < chariotCapacity))
}

export function storageDays(date: string, now = new Date()) {
  const received = Date.parse(`${date}T00:00:00Z`)
  const localDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.max(0, Math.round((localDay - received) / 86_400_000))
}

export function describePlateaux(chariot: StockChariot) {
  const positions = Array.from({ length: plateauCount }, (_, index) => {
    const contents = chariot.contents.filter(entry => entry.position === index + 1)
    const quantity = contents.reduce((sum, entry) => sum + entry.quantity, 0)
    const state = contents.length > 1 ? 'mixed' : quantity === 0 ? 'empty'
      : quantity === plateauCapacity ? 'full' : 'partial'
    return { position: index + 1, contents, quantity, state }
  })
  return { front: positions.slice(0, 16), rear: positions.slice(16) }
}

export async function loadStorage(token: string, options: { barcode?: string; signal?: AbortSignal } = {}) {
  const query = options.barcode ? `?barcode=${encodeURIComponent(options.barcode)}` : ''
  const response = await fetch(`/api/storage${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal: options.signal,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Impossible de charger le stockage.')
  return data as StorageSnapshot
}
