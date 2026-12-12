export interface ScannerLot {
  id: string
  code_rotation: string | null
  rotation_code: string | null
  bon_reception_no: string
  bon_integre_no: string | null
  reception_date: string
  oeufs_entiers: number | null
  responsable: string | null
  accepted_qty: number | null
  strain: string | null
  batiment: string | null
  closed_at: string | null
}

export const lotIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
