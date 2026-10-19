/**
 * The public data format, TypeScript side. Spec: docs/public-data.md.
 * Mirrors apps/pipeline/src/ghostwatch_pipeline/publish/format.py; change both together.
 */
import { z } from 'zod'

export const FORMAT_VERSION = 2
export const NOT_SCORED = 255
export const NO_REGION = 255
export const NO_PROVINCE = 255
export const NO_MUNICIPALITY = 65535
export const NO_BARANGAY = 65535
export const SCORE_SCALE = 250

export const SIGNAL_CODES = [
  'few_bidders',
  'near_ceiling',
  'fast_finish',
  'near_duplicate',
  'concentration',
  'doc_mismatch',
  'location_mismatch',
] as const
export type SignalCode = (typeof SIGNAL_CODES)[number]

const columnType = z.enum(['float32', 'uint32', 'uint16', 'uint8'])
const table = z.object({
  file: z.string(),
  bytes: z.number(),
  columns: z.array(z.object({ name: z.string(), type: columnType, offset: z.number() })),
})

export const manifestSchema = z.object({
  format_version: z.number(),
  kind: z.enum(['mock', 'real']),
  snapshot_id: z.string(),
  generated_at: z.string(),
  counts: z.object({
    projects: z.number(),
    sites: z.number(),
    /** Projects with at least one site on the map; the rest are `unmapped`. */
    mapped: z.number(),
    unmapped: z.number(),
  }),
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
  projects: table,
  sites: table,
  barangay_outlines: z.string().optional(),
  /** Folder of full-detail city/municipality outlines, one file each, fetched for the one in focus. */
  municipality_outlines: z.string().optional(),
  province_outlines: z.string().optional(),
  region_outlines: z.string().optional(),
  /** The lines between the units of each level, one file per level. */
  borders: z
    .object({
      region: z.string(),
      province: z.string(),
      municipality: z.string(),
      barangay: z.string(),
    })
    .optional(),
})
export type Manifest = z.infer<typeof manifestSchema>

/** One row per project, by project index; columns are views onto one downloaded buffer. */
export interface Projects {
  count: number
  award: Float32Array
  signals: Uint16Array
  score: Uint8Array
  band: Uint8Array
  categoryGroup: Uint8Array
}

/**
 * One row per site (a distinct spot a project builds at), ordered by project. A site with a map
 * point counts where the point is; one without counts where its labels say.
 */
export interface Sites {
  count: number
  lng: Float32Array
  lat: Float32Array
  project: Uint32Array
  /** Index into barangays.json, where known. */
  barangay: Uint16Array
  municipality: Uint16Array
  province: Uint8Array
  region: Uint8Array
  /** Project `i`'s sites are rows `start[i]` up to (not including) `start[i + 1]`. */
  start: Uint32Array
}

type LngLat = [number, number]
type BBox = [number, number, number, number]

export interface Places {
  /** Regions north to south: DPWH's name, and the label people read. */
  regions: { name: string; label: string; center: LngLat; bbox: BBox }[]
  provinces: { name: string; region: number; psgc: string; center: LngLat; bbox: BBox }[]
  municipalities: { name: string; province: number; psgc: string; center: LngLat; bbox: BBox }[]
  /** The country's land, to tell a gap between simplified barangay borders from the sea. */
  country?: Outline
}

export interface Barangay {
  name: string
  municipality: number
  psgc: string
  center: LngLat
}

/** A place's border: polygons, each a list of rings (outer first, then holes). */
export interface Outline {
  bbox: BBox
  polygons: LngLat[][][]
}

/** A city's or municipality's full-detail border, with its barangays' (by barangays.json index). */
export interface MunicipalityOutline extends Outline {
  barangays?: (Outline & { barangay: number })[]
}

/** The kinds of place with a border, largest first. */
export type AreaKind = 'region' | 'province' | 'municipality' | 'barangay'

/** Lines between places, each a list of [lng, lat]. */
export type Lines = LngLat[][]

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
  | {
      code: 'location_mismatch'
      /** Positions in the project's `sites`. */
      sites: number[]
      field: 'province' | 'region'
      labelled: string
      found: string
      by: string
    }

/** Where a project builds: one distinct spot (or, with no map point, one place its parts name). */
export interface ProjectSite {
  /** As the components name them; can disagree with the map point (a location_mismatch). */
  region: string | null
  province: string | null
  latitude: number | null
  longitude: number | null
  psgc_barangay: string | null
  psgc_municipality: string | null
  psgc_province: string | null
  components: { description: string; type_of_work: string | null }[]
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
  /** Who handles it: a region (or "Central Office") and its office. Never the location. */
  office_region: string
  office: string
  location_method: 'coordinates' | 'text' | 'none'
  /** Where it is built, in the same order as its rows in the sites table. */
  sites: ProjectSite[]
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
