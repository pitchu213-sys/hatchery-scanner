export const plateauCapacity = 150
export const plateauCount = 32

export interface PlateauContent {
  position: number
  lot_id: string
  quantity: number
  reception: string
  lot: string
  reception_date: string
}

export interface Chariot {
  id: string
  number: string
  barcode: string | null
  contents: PlateauContent[]
}

export interface TriageState {
  triage: { id: string; bon_triage: string; incube: number } | null
  allocations: { number: string; quantity: number }[]
}

export function quantityAt(contents: PlateauContent[], position: number) {
  return contents.filter(content => content.position === position)
    .reduce((total, content) => total + content.quantity, 0)
}

export function capacityAt(contents: PlateauContent[], position: number, lotId: string) {
  const entries = contents.filter(content => content.position === position)
  const hasLot = entries.some(entry => entry.lot_id === lotId)
  if (!hasLot && new Set(entries.map(entry => entry.lot_id)).size >= 2) return 0
  return plateauCapacity - quantityAt(entries, position)
}

export function suggestPlateaux(contents: PlateauContent[], lotId: string, amount: number) {
  const positions = Array.from({ length: plateauCount }, (_, index) => index + 1)
  const partial = positions.filter(position => quantityAt(contents, position) > 0
    && capacityAt(contents, position, lotId) > 0)
  const empty = positions.filter(position => quantityAt(contents, position) === 0)
  const ordered = [...partial.reverse(), ...empty]
  const proposal: Record<number, number> = {}
  let remaining = amount

  for (const position of ordered) {
    const quantity = Math.min(remaining, capacityAt(contents, position, lotId))
    if (quantity <= 0) break
    proposal[position] = quantity
    remaining -= quantity
  }

  return proposal
}
