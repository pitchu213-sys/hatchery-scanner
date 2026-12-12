export const machineLabels = {
  available: 'Disponible',
  loading: 'En chargement',
  incubating: 'En incubation',
  transferring: 'En transfert',
  cleaning: 'En nettoyage',
}
export type MachineStatus = keyof typeof machineLabels
export interface RoomMachine {
  id: string
  barcode: string
  number: string
  machine_type: string
  max_oac: number
  slot_count: number
  carts: number
  oac: number
  start_dates: string[]
  status: MachineStatus
}
export type RoomTile = { x: number; y: number } & (
  { kind: 'incubator'; machine_id: string } | { kind: 'aisle' | 'door' }
)
export interface RoomLayout {
  revision: number
  columns: number
  rows: number
  tiles: RoomTile[]
}
export interface RoomSnapshot {
  count: number
  oac: number
  available: number
  active: number
  machines: RoomMachine[]
  layout: RoomLayout | null
  canEdit: boolean
}

export async function requestRoom(token: string, signal?: AbortSignal, layout?: RoomLayout) {
  const response = await fetch('/api/incubation-room', {
    method: layout ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(layout && { 'Content-Type': 'application/json' }) },
    cache: 'no-store', signal, body: layout ? JSON.stringify(layout) : undefined,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Impossible de joindre Hatchery.')
  return data
}
