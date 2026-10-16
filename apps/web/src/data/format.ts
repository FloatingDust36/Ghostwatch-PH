/**
 * The public data format, TypeScript side. Spec: docs/public-data.md.
 * Mirrors apps/pipeline/src/ghostwatch_pipeline/publish/format.py; change both together.
 */
import { z } from 'zod'

export const FORMAT_VERSION = 1
export const NOT_SCORED = 255
export const NO_REGION = 255
export const NO_MUNICIPALITY = 65535
export const SCORE_SCALE = 250

export const SIGNAL_CODES = [
  'few_bidders',
  'near_ceiling',
  'fast_finish',
  'near_duplicate',
  'concentration',
  'doc_mismatch',
] as const
export type SignalCode = (typeof SIGNAL_CODES)[number]

const columnType = z.enum(['float32', 'uint16', 'uint8'])

export const manifestSchema = z.object({
  format_version: z.number(),
  kind: z.enum(['mock', 'real']),
  snapshot_id: z.string(),
  generated_at: z.string(),
  counts: z.object({ projects: z.number(), mapped: z.number(), unmapped: z.number() }),
  chunk_size: z.number().int().positive(),
  sources: z.array(
    z.object({
      name: z.string(),
      url: z.string().nullable(),
      license: z.string().nullable(),
      retrieved_at: z.string(),
    }),
  ),
  lookups: z.object({
    category_groups: z.array(z.string()),
    regions: z.array(z.string()),
    signals: z.array(z.enum(SIGNAL_CODES)),
    bands: z.array(z.string()).length(3),
  }),
  points: z.object({
    file: z.string(),
    bytes: z.number(),
    columns: z.array(z.object({ name: z.string(), type: columnType, offset: z.number() })),
  }),
  barangay_outlines: z.string().optional(),
})
export type Manifest = z.infer<typeof manifestSchema>

/** One row per project, by project index; columns are views onto one downloaded buffer. */
export interface Points {
  count: number
  lng: Float32Array
  lat: Float32Array
  award: Float32Array
  signals: Uint16Array
  municipality: Uint16Array
  score: Uint8Array
  band: Uint8Array
  categoryGroup: Uint8Array
  region: Uint8Array
}

type LngLat = [number, number]
type BBox = [number, number, number, number]

export interface Places {
  regions: { name: string; center: LngLat; bbox: BBox }[]
  provinces: { name: string; region: number; psgc: string; center: LngLat; bbox: BBox }[]
  municipalities: { name: string; province: number; psgc: string; center: LngLat; bbox: BBox }[]
  /** The country's land, to tell a gap between simplified barangay borders from the sea. */
  country?: BarangayOutline
}

export interface Barangay {
  name: string
  municipality: number
  psgc: string
  center: LngLat
}

/** A barangay's border: polygons, each a list of rings (outer first, then holes). */
export interface BarangayOutline {
  bbox: BBox
  polygons: LngLat[][][]
}

export type Signal =
  | { code: 'few_bidders'; bidders: number }
  | { code: 'near_ceiling'; award_to_abc: number }
  | { code: 'fast_finish'; days: number; peer_median_days: number; peers: string }
  | { code: 'near_duplicate'; similar_to: string; similarity: number }
  | { code: 'concentration'; share: number; area: string; period: string }
  | {
      code: 'doc_mismatch'
      field: string
      record_value: number
      document_value: number
      document: string
    }

export interface Bidder {
  bidder_name: string
  pcab_id: string | null
  participation: number | null
  is_winner: boolean
}

/** A full project record. Field names follow the A1 ledger; null means "not recorded". */
export interface Project {
  contract_id: string
  description: string
  category: string
  category_group: string
  status: string
  infra_year: number
  program_name: string | null
  source_of_funds: string | null
  budget: number | null
  abc: number | null
  award_amount: number | null
  advertisement_date: string | null
  bid_submission_deadline: string | null
  date_of_award: string | null
  contract_effectivity_date: string | null
  start_date: string | null
  completion_date: string | null
  expiry_date: string | null
  progress: number | null
  contractor_raw: string | null
  contractor_id: string | null
  region: string
  deo: string
  latitude: number | null
  longitude: number | null
  psgc_barangay: string | null
  psgc_municipality: string | null
  psgc_province: string | null
  location_method: 'coordinates' | 'text' | 'none'
  contract_agreement_url: string | null
  notice_of_award_url: string | null
  notice_to_proceed_url: string | null
  advertisement_url: string | null
  has_images: boolean
  total_images: number
  report_count: number | null
  bidders: Bidder[]
  risk: { score: number; band: number; model_version: string; signals: Signal[] } | null
  source: string
  snapshot_id: string
  retrieved_at: string
}
