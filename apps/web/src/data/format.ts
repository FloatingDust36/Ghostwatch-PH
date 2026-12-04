/**
 * The public data format, TypeScript side. Spec: docs/public-data.md.
 * Mirrors apps/pipeline/src/ghostwatch_pipeline/publish/format.py; change both together.
 */
import { z } from 'zod'

export const FORMAT_VERSION = 4
export const NO_REGION = 255
export const NO_PROVINCE = 255
export const NO_MUNICIPALITY = 65535
export const NO_BARANGAY = 65535
/** sites.water for a site without coordinates. */
export const NO_PIN = 255

/** The ledger's red flag codes; bit k of projects.redFlags is RED_FLAG_CODES[k]. */
export const RED_FLAG_CODES = [
  'no_components',
  'no_coordinates',
  'far_offshore',
  'province_empty',
  'region_empty',
  'location_mismatch',
  'placeholder_date',
  'budget_zero',
  'completed_before_start',
  'awarded_before_advertised',
  'award_above_ceiling',
  'near_ceiling',
  'few_bidders',
  'missing_data',
  'no_photos',
] as const
export type RedFlagCode = (typeof RED_FLAG_CODES)[number]

/** Where a site's pin is (sites.water): an index into this list, or NO_PIN. */
export const WATER = ['land', 'municipal_waters', 'far_offshore'] as const
export const FAR_OFFSHORE = WATER.indexOf('far_offshore')

const columnType = z.enum(['float32', 'uint32', 'uint16', 'uint8'])
const table = z.object({
  file: z.string(),
  bytes: z.number(),
  columns: z.array(z.object({ name: z.string(), type: columnType, offset: z.number() })),
})

export const manifestSchema = z.object({
  format_version: z.number(),
  /** The ledger snapshot these files were built from ("v2"). */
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
  /** The descriptions' files, in project order (absent before ADR 0032: one descriptions.txt). */
  descriptions: z.array(z.string()).optional(),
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
    red_flags: z.array(z.enum(RED_FLAG_CODES)),
    bands: z.array(z.string()).length(2),
    water: z.array(z.enum(WATER)),
    statuses: z.array(z.string()),
  }),
  projects: table,
  sites: table,
  barangay_outlines: z.string().optional(),
  /** Folder of each project's record exactly as the source holds it, chunk_size a file,
   * gzip-compressed (NNNN.json.gz): a card's Sources. */
  source_records: z.string().optional(),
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
  /** Bit k set: red flag lookups.red_flags[k] raised (each kind once, however often). */
  redFlags: Uint32Array
  /** Index into lookups.bands: 0 with no red flag, 1 with any (ADR 0041). */
  band: Uint8Array
  categoryGroup: Uint8Array
  /** Index into lookups.statuses ("Completed", "On-Going", …). */
  status: Uint8Array
}

/**
 * One row per site (one component of a project), ordered by project. A site placed from its
 * coordinates counts where they are; one placed from its labels (no coordinates, or far offshore)
 * counts at the province or region they name.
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
  /** Where its pin is: an index into WATER, or NO_PIN. */
  water: Uint8Array
  /** Project `i`'s sites are rows `start[i]` up to (not including) `start[i + 1]`. */
  start: Uint32Array
}

type LngLat = [number, number]
type BBox = [number, number, number, number]

export interface Places {
  /** Regions north to south: DPWH's name, and the label people read. */
  regions: { name: string; label: string; psgc: string; center: LngLat; bbox: BBox }[]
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

/** One red flag, as the ledger writes it. */
export interface RedFlag {
  code: RedFlagCode
  /** The component's position in the record's sites (counting from 1), or null for the project. */
  component: number | null
  /** The record's field: "components[].province", "budget". */
  field: string
  /** What the record says, or null when it says nothing. */
  value: string | null
  /** What was found instead, or null. */
  found: string | null
}

/** One component of a project: where it is, and how the ledger placed it. */
export interface ProjectSite {
  /** Its place in the record, counting from 1 (what red_flags[].component names). */
  position: number
  component_id: string | null
  description: string | null
  infra_type: string | null
  type_of_work: string | null
  /** components[].region and components[].province as written (they can be wrong). */
  region_label: string | null
  province_label: string | null
  latitude: number | null
  longitude: number | null
  psgc_barangay: string | null
  psgc_municipality: string | null
  psgc_province: string | null
  psgc_region: string | null
  placed_level: 'barangay' | 'municipality' | 'province' | 'region' | null
  /** How it was placed, or null when it was placed nowhere. */
  placed_by: 'coordinates' | 'municipal_waters' | 'labels' | null
  /** Metres from the nearest barangay, for coordinates in the water. */
  water_m: number | null
}

export interface Bidder {
  bidder_name: string
  pcab_id: string | null
  participation: number | null
  is_winner: boolean
}

/** A full project record. Field names follow the A1 ledger; null means "not recorded". */
/** One thing the AI's review of a record found, with the fields it rests on (ADR 0051). */
export interface AiFinding {
  key: string
  title: string
  why: string
  fields: { path: string; value: string }[]
}

/** One of DPWH's photos of a project, as the photo review saw it (ADR 0069). */
export interface SitePhoto {
  url: string
  /** The stage DPWH filed it under: mobilization, progress, completion. */
  purpose: string
  captured_at: string
  component_id: string
  latitude: number | null
  longitude: number | null
}

/** One thing the AI saw wrong in the photos, naming them by their places in the list, from 1. */
export interface PhotoFinding {
  key: string
  title: string
  why: string
  photos: number[]
}

/** The AI's review of DPWH's photos: exactly the photos it was shown, and what it found. */
export interface PhotoReview {
  photos: SitePhoto[]
  findings: PhotoFinding[]
  model: string
}

/** Something DPWH's record leaves empty, zero, or never marked (a record fetched on the admin
 * screen; ADR 0068). */
export interface DataGap {
  field: string
  note: string
  /** The red flag it raises, if any. */
  flag: 'missing_data' | 'no_photos' | null
}

export interface Project {
  data_gaps?: DataGap[]
  contract_id: string
  description: string
  category: string
  category_group: string
  status: string
  procurement_status: string | null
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
  /** Every ID in contractor_raw, with DPWH's revoked mark. */
  contractor_ids: { id: string; revoked: boolean }[]
  /** Who handles it: a region (or "Central Office") and its office. Never the location. */
  office_region: string
  office: string
  /** coordinates (a component placed from its coordinates), labels, or none (no components). */
  location_method: 'coordinates' | 'labels' | 'none'
  /** Its components, in record order: the same order as its rows in the sites table. */
  sites: ProjectSite[]
  contract_agreement_url: string | null
  notice_of_award_url: string | null
  notice_to_proceed_url: string | null
  advertisement_url: string | null
  has_images: boolean
  total_images: number
  report_count: number | null
  red_flags: RedFlag[]
  /** What the AI's review of the whole record found, as far as an administrator checked it
   * (published projects only; ADR 0051). */
  ai_review?: AiFinding[]
  /** DPWH's photos and what the AI found in them, as far as an administrator accepted it
   * (published projects only; ADR 0069). */
  photo_review?: PhotoReview | null
  /** Index into lookups.bands. */
  band: number
  bidders: Bidder[]
  source: string
  snapshot_id: string
  retrieved_at: string
}
