import { plateauCapacity, plateauCount, type PlateauContent } from './chariot-allocation'

export const rackCapacity = plateauCount * plateauCapacity

// A reception UUID, not the rotation code, determines the colour everywhere.
export function receptionColor(id: string) {
  let hash = 2166136261
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  const value = hash >>> 0
  return `hsl(${value % 360}, ${65 + ((value >>> 10) % 15)}%, ${38 + ((value >>> 18) % 13)}%)`
}

export function rackReceptions(contents: PlateauContent[]) {
  const grouped = new Map<string, PlateauContent>()
  for (const entry of contents) {
    if (entry.quantity <= 0) continue
    const previous = grouped.get(entry.lot_id)
    grouped.set(entry.lot_id, { ...entry, quantity: (previous?.quantity ?? 0) + entry.quantity })
  }
  return Array.from(grouped.values()).sort((a, b) =>
    a.reception_date.localeCompare(b.reception_date) || a.lot_id.localeCompare(b.lot_id))
}

export function rackTrays(contents: PlateauContent[]) {
  return Array.from({ length: plateauCount }, (_, index) => {
    const position = index + 1
    const entries = rackReceptions(contents.filter(entry => entry.position === position))
    const quantity = entries.reduce((sum, entry) => sum + entry.quantity, 0)
    return { position, entries, quantity }
  })
}

export function previewContents(contents: PlateauContent[], proposal: Record<number, number>,
  reception: Omit<PlateauContent, 'position' | 'quantity'>): PlateauContent[] {
  return [...contents, ...Object.entries(proposal).filter(([, quantity]) => quantity > 0)
    .map(([position, quantity]) => ({ ...reception, position: Number(position), quantity }))]
}
