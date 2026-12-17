import {
  NO_MUNICIPALITY,
  NO_PROVINCE,
  NO_REGION,
  type Places,
  type Projects,
  type Sites,
} from '../data'
import { redFlagKinds } from '../format/redFlags'
import { municipalityName, provinceName, regionName } from '../map/places'

/** The table's columns that can be sorted. */
export type SortKey = 'id' | 'description' | 'place' | 'category' | 'status' | 'amount' | 'redFlags'

export interface Sort {
  key: SortKey
  descending: boolean
}

/** Most red flags first: the projects that warrant a look come up top. */
export const DEFAULT_SORT: Sort = { key: 'redFlags', descending: true }

export const PAGE_SIZE = 50

/**
 * Where a project is, in words, from its first site that names a place: "Malolos City, Bulacan",
 * the province or region alone when that is all its record gives, or nothing.
 */
export function placeText(places: Places, sites: Sites, project: number): string {
  for (let row = sites.start[project]; row < sites.start[project + 1]; row++) {
    const m = sites.municipality[row]
    if (m !== NO_MUNICIPALITY) {
      const entry = places.municipalities[m]
      return `${municipalityName(entry.name)}, ${provinceName(places.provinces[entry.province].name)}`
    }
    if (sites.province[row] !== NO_PROVINCE) {
      return provinceName(places.provinces[sites.province[row]].name)
    }
    if (sites.region[row] !== NO_REGION) return regionName(places, sites.region[row])
  }
  return ''
}

/** What each column sorts by, for every project, computed once per snapshot. */
export interface SortValues {
  ids: readonly string[]
  descriptions: readonly string[]
  places: readonly string[]
  /** Category group names (sorted alphabetically, not by their index). */
  categories: readonly string[]
  projects: Projects
}

/** The projects to list: those the filters keep (all of them with no filter). */
export function tableRows(count: number, keep: Uint8Array | null): Uint32Array {
  if (!keep) return Uint32Array.from({ length: count }, (_, i) => i)
  const rows: number[] = []
  for (let i = 0; i < count; i++) if (keep[i]) rows.push(i)
  return Uint32Array.from(rows)
}

const text = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

/**
 * The rows in the sort's order. Ties keep the projects' own order (by contract ID); a missing
 * value (no amount, no place) always comes last, whichever way the column is sorted.
 */
export function sortRows(rows: Uint32Array, sort: Sort, values: SortValues): Uint32Array {
  const { projects } = values
  const sign = sort.descending ? -1 : 1
  const byText = (list: readonly string[]) => (a: number, b: number) => {
    const [x, y] = [list[a], list[b]]
    if (!x || !y) return x === y ? 0 : x ? -1 : 1 // empty last
    return sign * text.compare(x, y)
  }
  const byNumber = (value: (i: number) => number) => (a: number, b: number) => {
    const [x, y] = [value(a), value(b)]
    if (Number.isNaN(x) || Number.isNaN(y)) {
      return Number.isNaN(x) === Number.isNaN(y) ? 0 : Number.isNaN(x) ? 1 : -1 // missing last
    }
    return sign * (x - y)
  }
  const compare = {
    id: byText(values.ids),
    description: byText(values.descriptions),
    place: byText(values.places),
    category: byText(values.categories),
    status: byNumber((i) => projects.status[i]),
    amount: byNumber((i) => projects.award[i]),
    redFlags: byNumber((i) => redFlagKinds(projects.redFlags[i])),
  }[sort.key]
  return Uint32Array.from(rows).sort((a, b) => compare(a, b) || a - b)
}

/** One page of the sorted rows (0-based), and how many pages there are. */
export function page(rows: Uint32Array, number: number): { rows: Uint32Array; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const at = Math.min(Math.max(0, number), pages - 1)
  return { rows: rows.subarray(at * PAGE_SIZE, (at + 1) * PAGE_SIZE), pages }
}
