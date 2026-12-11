/**
 * Ghost's data and site tools (A18, ADR 0035): plain functions over the map's own loaded data,
 * using the same search, filters, and area summary as the screen, so Ghost's numbers are the
 * screen's. Each returns a small, plain object for the model; every figure in it comes from here.
 */
import { findingCount, type ProcessingReport } from '../api/processing'
import type { TrackedReport } from '../api/reports'
import { STATUS_LABELS } from '../api/reports'
import type { Barangay, PublicData, RedFlagCode } from '../data'
import { readableDescription, shortDescription } from '../format/description'
import { contractorName, pesoShort, statusText } from '../format/record'
import { documentName, explainRedFlags, RED_FLAG_CHECKS, RED_FLAG_LABELS } from '../format/redFlags'
import {
  BAND_RULES,
  BASEMAP,
  BORDERS,
  COLUMNS,
  PROCESSING_FINDINGS,
  RED_FLAGS_ARE_NOT_FINDINGS,
} from '../format/siteText'
import { municipalityName, provinceName, regionName } from '../map/places'
import { areaByCode, codeOf, COUNTRY } from '../map/placeCodes'
import { searchMunicipalities } from '../map/municipalities'
import { searchBarangays, searchProvinces, searchRegions } from '../search/search'
import { inArea, summarize, type Area } from '../state/areaSummary'
import { isFiltering, matches, type Filters } from '../state/filters'

const LIMIT = 10

/** What the tools need from the page. Network lookups are passed in (tests give real ones). */
export interface ToolContext {
  data: PublicData
  /** The map's filters now (the default for counts and lists). */
  filters: Filters
  /** The place in focus now, or null (the default place). */
  focus: Area | null
  searchDescriptions(words: string, limit: number): Promise<{ index: number }[]>
  processingReports(contractId: string): Promise<ProcessingReport[]>
  publishedCount(contractId: string): Promise<number>
  trackReport(code: string): Promise<TrackedReport | null>
}

/** Ghost's filters, as the model writes them (names and codes, not indexes). */
export interface GhostFilters {
  bands?: string[]
  kinds?: string[]
  red_flags?: string[]
  regions?: string[]
}

export class ToolError extends Error {}

// --- Places ---------------------------------------------------------------------------------

export interface PlaceFound {
  code: string
  name: string
  level: 'region' | 'province' | 'city or municipality' | 'barangay'
  in: string
}

/** A place by its code ('PH', or a PSA code from find_place) as an area of the map. */
export async function areaOf(data: PublicData, code: string): Promise<Area> {
  const area = await areaByCode(data, code)
  if (!area) throw new ToolError(`No place has the code ${code}; use find_place.`)
  return area
}

export async function findPlace(data: PublicData, name: string): Promise<{ places: PlaceFound[] }> {
  const { places } = data
  const barangays: readonly Barangay[] = await data.barangays()
  const found: PlaceFound[] = [
    ...searchRegions(places, name, 2).map((m) => ({
      code: places.regions[m.index].psgc,
      name: m.name,
      level: 'region' as const,
      in: m.where,
    })),
    ...searchProvinces(places, name, 3).map((m) => ({
      code: places.provinces[m.index].psgc,
      name: m.name,
      level: 'province' as const,
      in: m.where,
    })),
    ...searchMunicipalities(places, name, 4).map((m) => ({
      code: places.municipalities[m.index].psgc,
      name: m.name,
      level: 'city or municipality' as const,
      in: m.province,
    })),
    ...searchBarangays(places, barangays, name, 4).map((m) => ({
      code: barangays[m.index].psgc,
      name: m.name,
      level: 'barangay' as const,
      in: m.where,
    })),
  ]
  return { places: found.filter((p) => p.code) }
}

// --- Filters --------------------------------------------------------------------------------

/** Ghost's filters as the map's (indexes into the manifest's lookups). */
export function toFilters(data: PublicData, f: GhostFilters | undefined, base: Filters): Filters {
  if (!f) return base
  const { lookups } = data.manifest
  const pick = (names: string[] | undefined, list: readonly string[], what: string) =>
    (names ?? []).map((name) => {
      const index = list.findIndex((item) => item.toLowerCase() === name.toLowerCase())
      if (index < 0) throw new ToolError(`No ${what} called ${name}.`)
      return index
    })
  const regions = (f.regions ?? []).map((code) => {
    const index = data.places.regions.findIndex((r) => r.psgc === code)
    if (index < 0) throw new ToolError(`No region has the code ${code}; use find_place.`)
    return index
  })
  return {
    bands: pick(f.bands, lookups.bands, 'band'),
    groups: pick(f.kinds, lookups.category_groups, 'kind of project'),
    redFlags: pick(f.red_flags, lookups.red_flags, 'red flag'),
    regions,
  }
}

/** The map's filters in Ghost's words. */
export function describeFilters(data: PublicData, f: Filters): GhostFilters {
  const { lookups } = data.manifest
  return {
    bands: f.bands.map((i) => lookups.bands[i]),
    kinds: f.groups.map((i) => lookups.category_groups[i]),
    red_flags: f.redFlags.map((i) => lookups.red_flags[i]),
    regions: f.regions.map((i) => data.places.regions[i].psgc),
  }
}

// --- Counts and lists -----------------------------------------------------------------------

const kindsOfRedFlag = (bits: number) => {
  let n = 0
  for (let b = bits; b; b &= b - 1) n++
  return n
}

/** The projects in an area under filters, by project index (as the area summary counts them). */
function projectsIn(data: PublicData, area: Area, filters: Filters): number[] {
  const { projects, sites } = data
  const m = isFiltering(filters) ? matches(projects, sites, filters) : null
  const found: number[] = []
  for (let i = 0; i < projects.count; i++) {
    if (m && !m.projects[i]) continue
    let here = area.kind === 'country'
    for (let row = sites.start[i]; !here && row < sites.start[i + 1]; row++) {
      if (m && !m.sites[row]) continue
      if (inArea(sites, row, area)) here = true
    }
    if (here) found.push(i)
  }
  return found
}

export async function areaSummary(
  ctx: ToolContext,
  place?: string,
  filters?: GhostFilters,
): Promise<Record<string, unknown>> {
  const { data } = ctx
  const area = place ? await areaOf(data, place) : (ctx.focus ?? (await areaOf(data, COUNTRY)))
  const f = toFilters(data, filters, ctx.filters)
  const m = isFiltering(f) ? matches(data.projects, data.sites, f) : null
  const s = summarize(data.projects, data.sites, area, m)
  const { lookups } = data.manifest
  const bands = lookups.bands.map(() => 0)
  const kinds = lookups.category_groups.map(() => 0)
  for (const i of projectsIn(data, area, f)) {
    bands[data.projects.band[i]]++
    kinds[data.projects.categoryGroup[i]]++
  }
  return {
    place: area.name,
    code: await codeOf(data, area),
    filters: describeFilters(data, f),
    projects: s.projects,
    pesos_in_contracts: Math.round(s.contracts),
    pesos_text: pesoShort(s.contracts),
    bands: Object.fromEntries(lookups.bands.map((band, k) => [band, bands[k]])),
    kinds: Object.fromEntries(
      lookups.category_groups.map((kind, k) => [kind, kinds[k]]).filter(([, n]) => n),
    ),
    not_pinned: s.unpinned.length,
  }
}

/** Where a project builds, in words: its first site's city or municipality and province. */
function whereOf(data: PublicData, i: number): string {
  const { sites, places } = data
  const row = sites.start[i]
  if (row === sites.start[i + 1]) return 'No location in its record'
  const town = places.municipalities[sites.municipality[row]]
  if (town) {
    const province = places.provinces[town.province]
    return `${municipalityName(town.name)}, ${provinceName(province?.name ?? '')}`
  }
  const province = places.provinces[sites.province[row]]
  return province ? provinceName(province.name) : regionName(places, sites.region[row])
}

async function rows(data: PublicData, indexes: number[]) {
  const [ids, descriptions] = await Promise.all([data.ids(), data.descriptions()])
  const { projects, manifest } = data
  return indexes.map((i) => {
    const bits = projects.redFlags[i]
    const flags = manifest.lookups.red_flags.filter((_, k) => bits & (1 << k))
    return {
      contract_id: ids[i],
      description: shortDescription(descriptions[i]),
      where: whereOf(data, i),
      band: manifest.lookups.bands[projects.band[i]],
      red_flags: flags.map((code) => RED_FLAG_LABELS[code as RedFlagCode]),
      contract: Number.isNaN(projects.award[i]) ? null : Math.round(projects.award[i]),
      contract_text: Number.isNaN(projects.award[i])
        ? 'Not recorded'
        : pesoShort(projects.award[i]),
    }
  })
}

export async function listProjects(
  ctx: ToolContext,
  place?: string,
  filters?: GhostFilters,
  sort: 'most_red_flags' | 'largest_contract' = 'most_red_flags',
  limit = 5,
): Promise<Record<string, unknown>> {
  const { data } = ctx
  const area = place ? await areaOf(data, place) : (ctx.focus ?? (await areaOf(data, COUNTRY)))
  const f = toFilters(data, filters, ctx.filters)
  const { projects } = data
  const award = (i: number) => (Number.isNaN(projects.award[i]) ? -1 : projects.award[i])
  const found = projectsIn(data, area, f).sort((a, b) =>
    sort === 'largest_contract'
      ? award(b) - award(a)
      : kindsOfRedFlag(projects.redFlags[b]) - kindsOfRedFlag(projects.redFlags[a]) ||
        award(b) - award(a),
  )
  return {
    place: area.name,
    filters: describeFilters(data, f),
    sorted_by: sort,
    total: found.length,
    projects: await rows(data, found.slice(0, Math.min(Math.max(limit, 1), LIMIT))),
  }
}

export async function searchProjects(
  ctx: ToolContext,
  words: string,
  place?: string,
): Promise<Record<string, unknown>> {
  const { data } = ctx
  const hits = await ctx.searchDescriptions(words, 200)
  let indexes = hits.map((h) => h.index)
  if (place) {
    const area = await areaOf(data, place)
    const { sites } = data
    indexes = indexes.filter((i) => {
      for (let row = sites.start[i]; row < sites.start[i + 1]; row++) {
        if (inArea(sites, row, area)) return true
      }
      return false
    })
  }
  return {
    words,
    found: indexes.length,
    projects: await rows(data, indexes.slice(0, LIMIT)),
  }
}

// --- One project ----------------------------------------------------------------------------

export async function getProject(ctx: ToolContext, contractId: string) {
  const { data } = ctx
  const index = await data.indexOf(contractId.trim().toUpperCase())
  if (index === undefined) throw new ToolError(`No project has the contract ID ${contractId}.`)
  const project = await data.project(index)
  const [findings, reports] = await Promise.all([
    ctx.processingReports(project.contract_id).catch(() => null),
    ctx.publishedCount(project.contract_id).catch(() => null),
  ])
  const places = new Set(project.sites.map((_, k) => whereOfSite(data, index, k)))
  return {
    contract_id: project.contract_id,
    description: readableDescription(project.description),
    kind: project.category_group,
    status: statusText(project.status, project.progress),
    contract: project.award_amount,
    contract_text: pesoShort(project.award_amount),
    contractor: project.contractor_raw ? contractorName(project.contractor_raw) : 'Not recorded',
    awarded: project.date_of_award ?? 'Not recorded',
    started: project.start_date ?? 'Not recorded',
    completed: project.completion_date ?? 'Not recorded',
    sites: project.sites.length,
    where: [...places].slice(0, 6),
    handled_by: `${project.office} (${project.office_region})`,
    band: data.manifest.lookups.bands[project.band],
    red_flags: explainRedFlags(project).map((r) => ({ what: r.title, why: r.detail })),
    processing_findings:
      findings === null ? 'Could not be loaded' : processingWords(findings.find(findingCount)),
    citizen_reports: reports,
  }
}

/** What processing found in a project, as a watcher accepted it, in short. */
function processingWords(report: ProcessingReport | undefined) {
  if (!report) return 'None published'
  const said = (f: { title: string; why: string }) => `${f.title}: ${f.why}`
  return {
    record: report.record.map(said),
    photos: (report.photos?.findings ?? []).map(said),
    documents: report.documents.map((d) => ({
      document: documentName(d.doc_type),
      found: d.red_flags.map((f) => `${said(f)} (page ${f.page})`),
    })),
  }
}

function whereOfSite(data: PublicData, project: number, k: number): string {
  const { sites, places } = data
  const row = data.sites.start[project] + k
  const town = places.municipalities[sites.municipality[row]]
  if (town)
    return `${municipalityName(town.name)}, ${provinceName(places.provinces[town.province]?.name ?? '')}`
  const province = places.provinces[sites.province[row]]
  return province ? provinceName(province.name) : 'Not placed'
}

// --- The site's own words -------------------------------------------------------------------

export type Topic =
  | 'bands'
  | 'red_flags'
  | 'processing_findings'
  | 'sources'
  | 'borders'
  | 'reports'
  | 'tracking'
  | 'card'
  | 'not_pinned'
  | 'ghost'

export function explain(data: PublicData, topic: Topic, redFlag?: string) {
  const { lookups } = data.manifest
  if (redFlag) {
    const code = redFlag as RedFlagCode
    if (!RED_FLAG_CHECKS[code]) throw new ToolError(`No red flag called ${redFlag}.`)
    return {
      red_flag: RED_FLAG_LABELS[code],
      checks: RED_FLAG_CHECKS[code],
      note: RED_FLAGS_ARE_NOT_FINDINGS,
    }
  }
  switch (topic) {
    case 'bands':
      return {
        bands: Object.fromEntries(lookups.bands.map((band, k) => [band, BAND_RULES[k]])),
        columns: COLUMNS,
        note: RED_FLAGS_ARE_NOT_FINDINGS,
      }
    case 'red_flags':
      return {
        red_flags: Object.fromEntries(
          lookups.red_flags.map((code) => [RED_FLAG_LABELS[code], RED_FLAG_CHECKS[code]]),
        ),
        note: RED_FLAGS_ARE_NOT_FINDINGS,
      }
    case 'processing_findings':
      return { text: PROCESSING_FINDINGS }
    case 'sources':
      return {
        sources: [
          'Project records: the Department of Public Works and Highways (DPWH), as collected by BetterGov.',
          ...data.manifest.sources.map(
            (s) =>
              `${s.name}${s.license ? ` (${s.license})` : ''}, retrieved ${s.retrieved_at.slice(0, 10)}`,
          ),
          ...BASEMAP.map((s) => `Basemap: ${s.name} (${s.license})`),
        ],
      }
    case 'borders':
      return { text: BORDERS }
    case 'reports':
      return {
        text:
          'Anyone can report what they see at a project, without an account: the report form asks ' +
          'for the place, what is wrong, and up to three photos, and gives a tracking code. A ' +
          'reviewer removes names, faces, and house and plate numbers before anything is published ' +
          'under the Reports view, among the citizen reports. A report is one person’s account, ' +
          'not a finding.',
      }
    case 'tracking':
      return {
        text:
          'With the code from the report form, the Track page (or Ghost) shows whether the report ' +
          'was received, is under review, was published, or was not published, and when.',
      }
    case 'card':
      return {
        text:
          'A project’s card shows what it is, where, the contract, its status, and its red flags ' +
          'in plain words first, then AI Findings when a watcher has confirmed any; its full ' +
          'record, timeline, bidders, and documents open on request. View Reports shows its ' +
          'citizen reports. "Not recorded" means the record leaves it blank.',
      }
    case 'not_pinned':
      return {
        text:
          'A project is "not pinned" when its record gives no coordinates for a component, or ' +
          'coordinates far out at sea: it is counted in the province or region its record names, ' +
          'and listed under the "not pinned" badge, not drawn on the map.',
      }
    case 'ghost':
      return {
        text:
          'Ghost is the site’s guide: it looks things up in the map’s own data and moves the map. ' +
          'What visitors type is sent to free AI providers, some of which may keep it, so it asks for ' +
          'no personal details; the site stores no conversation. Ghost never takes or reads citizen ' +
          'reports.',
      }
  }
}

// --- Tracking -------------------------------------------------------------------------------

/** A report's status by its code, without its text (Ghost never reads reports, ADR 0027). */
export async function trackReportStatus(ctx: ToolContext, code: string) {
  const report = await ctx.trackReport(code)
  if (!report) return { found: false, note: 'No report has that code. Check it and try again.' }
  return {
    found: true,
    status: STATUS_LABELS[report.status],
    sent: report.sent_at.slice(0, 10),
    history: report.history.map((h) => ({
      status: STATUS_LABELS[h.status],
      on: h.at.slice(0, 10),
    })),
    project: report.matched_contract_id,
  }
}
