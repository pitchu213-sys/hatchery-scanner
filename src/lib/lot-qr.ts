export interface ScannerLot {
  id: string
  code_rotation: string | null
  reception_date: string
  accepted_qty: number | null
  strain: string | null
  batiment: string | null
  closed_at: string | null
}

export const lotIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
