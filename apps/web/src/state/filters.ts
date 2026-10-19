import { NOT_SCORED, type Manifest, type Places, type Projects, type Sites } from '../data'

/**
 * Which projects to show. Each list holds indexes into the manifest's lookups; an empty list
 * means "any". `bands` uses NOT_SCORED for projects not scored yet.
 */
export interface Filters {
  groups: number[]
  regions: number[]
  bands: number[]
  signals: number[]
}

export const NO_FILTERS: Filters = { groups: [], regions: [], bands: [], signals: [] }

export const isFiltering = (f: Filters) =>
  f.groups.length + f.regions.length + f.bands.length + f.signals.length > 0

/** "Region III" -> "region-iii": the readable form used in links. */
export function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export const NOT_SCORED_LABEL = 'Not yet scored'

/**
 * Every filter option, with its label and the slug that stands for it in a link. Regions read as
 * their labels ("Central Luzon (Region III)") but keep DPWH's name in links ("region-iii").
 */
export function filterOptions(manifest: Manifest, places?: Pick<Places, 'regions'>) {
  const { category_groups, regions, bands, signals } = manifest.lookups
  const options = (labels: string[]) =>
    labels.map((label, value) => ({ value, label, slug: slug(label) }))
  return {
    groups: options(category_groups),
    regions: regions.map((name, value) => ({
      value,
      label: places?.regions[value]?.label ?? name,
      slug: slug(name),
    })),
    bands: [
      ...options(bands),
      { value: NOT_SCORED, label: NOT_SCORED_LABEL, slug: slug(NOT_SCORED_LABEL) },
    ],
    signals: signals.map((code, value) => ({
      value,
      label: SIGNAL_LABELS[code] ?? code,
      slug: slug(code),
    })),
  }
}

/** Short names for the signals, for filter options and chips. */
export const SIGNAL_LABELS: Record<string, string> = {
  few_bidders: 'Only one bidder',
  near_ceiling: 'Near the price ceiling',
  fast_finish: 'Finished unusually fast',
  near_duplicate: 'Near-duplicate description',
  concentration: 'One contractor dominates',
  doc_mismatch: 'Document disagrees with record',
  location_mismatch: 'Location labels disagree',
}

type Lists = { category?: string; region?: string; band?: string; signal?: string }

/** Filters from a link's words; unknown words are ignored. */
export function filtersFromSearch(search: Lists, manifest: Manifest): Filters {
  const options = filterOptions(manifest)
  const pick = (words: string | undefined, list: { value: number; slug: string }[]) =>
    (words ?? '')
      .split(',')
      .map((word) => list.find((o) => o.slug === word.trim())?.value)
      .filter((v): v is number => v !== undefined)
      .filter((v, k, all) => all.indexOf(v) === k)
  return {
    groups: pick(search.category, options.groups),
    regions: pick(search.region, options.regions),
    bands: pick(search.band, options.bands),
    signals: pick(search.signal, options.signals),
  }
}

/** The link words for some filters (undefined where a list is empty, so it leaves the link). */
export function searchFromFilters(filters: Filters, manifest: Manifest): Lists {
  const options = filterOptions(manifest)
  const words = (values: number[], list: { value: number; slug: string }[]) =>
    values.length
      ? values
          .map((v) => list.find((o) => o.value === v)?.slug)
          .filter(Boolean)
          .join(',')
      : undefined
  return {
    category: words(filters.groups, options.groups),
    region: words(filters.regions, options.regions),
    band: words(filters.bands, options.bands),
    signal: words(filters.signals, options.signals),
  }
}

/** Whether a project passes the filters that are about the project itself (not its places). */
function projectPasses(projects: Projects, i: number, f: Filters): boolean {
  if (f.groups.length && !f.groups.includes(projects.categoryGroup[i])) return false
  if (f.bands.length && !f.bands.includes(projects.band[i])) return false
  if (f.signals.length && !f.signals.some((k) => (projects.signals[i] >> k) & 1)) return false
  return true
}

/** What the filters keep: 1 per project and per site shown, and how many projects that is. */
export interface Matches {
  projects: Uint8Array
  sites: Uint8Array
  count: number
}

/**
 * Apply the filters. Within a kind, any option matches (Roads OR Bridges); across kinds, all must
 * (Roads AND Region III). For signals, any chosen signal must have fired. A region matches the
 * sites built there, whoever handles the project; a project matches when any of its sites does,
 * and only those sites are shown.
 */
export function matches(projects: Projects, sites: Sites, f: Filters): Matches {
  const shownProjects = new Uint8Array(projects.count)
  const shownSites = new Uint8Array(sites.count)
  let count = 0
  for (let i = 0; i < projects.count; i++) {
    if (!projectPasses(projects, i, f)) continue
    if (!f.regions.length) shownProjects[i] = 1 // including projects with no sites
    for (let row = sites.start[i]; row < sites.start[i + 1]; row++) {
      if (!f.regions.length || f.regions.includes(sites.region[row])) {
        shownSites[row] = 1
        shownProjects[i] = 1
      }
    }
    count += shownProjects[i]
  }
  return { projects: shownProjects, sites: shownSites, count }
}

/** Add an option to a list, or take it out if it's there. */
export function toggle(list: number[], value: number): number[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}
