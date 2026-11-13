import type { Places, Projects, Sites } from '../data'
import { redFlagKinds } from '../format/redFlags'
import { SMOOTHING } from '../map/layers'
import { levelAt } from '../map/levels'
import {
  barangayAt,
  describePlace,
  isIndependentCity,
  municipalityName,
  provinceName,
  regionName,
  type PlaceLookup,
} from '../map/places'
import type { Matches } from './filters'

/** The place the view is about, at the level the zoom is on (levels.ts). Indexes are into places
 * (regions, provinces, municipalities) or barangays.json. */
export type Area =
  | { kind: 'country'; name: string }
  | { kind: 'region'; index: number; name: string }
  | { kind: 'province'; index: number; name: string }
  | { kind: 'municipality'; index: number; name: string }
  | { kind: 'barangay'; index: number; municipality: number; name: string }

export interface Summary {
  projects: number
  flagged: number // "Worth a closer look"
  contracts: number // pesos awarded, where recorded
  /** Projects with a site on the map here, and their kinds of red flag added up: what the
   * comparison uses, as the hex-bins count only what the map draws. */
  pinnedProjects: number
  pinnedKinds: number
  /** Projects counted here with no site on the map in this area (by project index). */
  unpinned: number[]
  /** Every project counted here (by project index). */
  all: number[]
}

const COUNTRY: Area = { kind: 'country', name: 'Philippines' }

/**
 * The area the view is about: the barangay, city or municipality, province (or the city itself,
 * if it's in no province), or region the center of the map is in, or the whole country. Over the
 * sea, the nearest coast's, as the center pin says ("Off the coast of …").
 */
export function areaInView(
  places: Places,
  lookup: PlaceLookup | null,
  lng: number,
  lat: number,
  zoom: number,
): Area {
  const level = levelAt(zoom)
  if (level === 'country' || !lookup) return COUNTRY
  const b = barangayAt(lookup, lng, lat)
  if (b === undefined) return COUNTRY
  const municipality = lookup.barangays[b].municipality
  const town = places.municipalities[municipality]
  const province = places.provinces[town.province]
  const asMunicipality: Area = {
    kind: 'municipality',
    index: municipality,
    name: municipalityName(town.name),
  }
  switch (level) {
    case 'barangay':
      return { kind: 'barangay', index: b, municipality, name: `Brgy. ${lookup.barangays[b].name}` }
    case 'municipality':
      return asMunicipality
    case 'province':
      return isIndependentCity(places, municipality)
        ? asMunicipality
        : { kind: 'province', index: town.province, name: provinceName(province.name) }
    case 'region':
      return { kind: 'region', index: province.region, name: regionName(places, province.region) }
  }
}

/**
 * The place the center pin puts in focus by landing on it: the area in view, on land only. None
 * for the whole country, and none over the sea, where the nearest coast can be far off screen.
 */
export function areaToFocus(
  places: Places,
  lookup: PlaceLookup | null,
  lng: number,
  lat: number,
  zoom: number,
): Exclude<Area, { kind: 'country' }> | null {
  if (!lookup) return null
  const area = areaInView(places, lookup, lng, lat, zoom)
  if (area.kind === 'country') return null
  return describePlace(lookup, lng, lat, zoom).onLand ? area : null
}

/** Whether a site row is in the area. */
export function inArea(sites: Sites, row: number, area: Area): boolean {
  switch (area.kind) {
    case 'country':
      return true
    case 'region':
      return sites.region[row] === area.index
    case 'province':
      return sites.province[row] === area.index
    case 'municipality':
      return sites.municipality[row] === area.index
    case 'barangay':
      return sites.barangay[row] === area.index
  }
}

/**
 * Counts for an area, over the projects (and sites) the filters keep. A project with sites in the
 * area counts once, with its whole contract value; the whole country also counts projects with no
 * sites at all.
 */
export function summarize(
  projects: Projects,
  sites: Sites,
  area: Area,
  matches: Matches | null,
): Summary {
  const summary: Summary = {
    projects: 0,
    flagged: 0,
    contracts: 0,
    pinnedProjects: 0,
    pinnedKinds: 0,
    unpinned: [],
    all: [],
  }
  for (let i = 0; i < projects.count; i++) {
    if (matches && !matches.projects[i]) continue
    let here = area.kind === 'country'
    let pinned = false
    for (let row = sites.start[i]; row < sites.start[i + 1]; row++) {
      if (matches && !matches.sites[row]) continue
      if (!inArea(sites, row, area)) continue
      here = true
      if (!Number.isNaN(sites.lng[row])) pinned = true
    }
    if (!here) continue
    summary.projects++
    summary.all.push(i)
    if (pinned) {
      summary.pinnedProjects++
      summary.pinnedKinds += redFlagKinds(projects.redFlags[i])
    }
    if (projects.band[i] > 0) summary.flagged++ // any red flag (ADR 0041)
    if (!Number.isNaN(projects.award[i])) summary.contracts += projects.award[i]
    if (!pinned) summary.unpinned.push(i)
  }
  return summary
}

export interface Comparison {
  /** Its red flags per project as a multiple of the national average (pulled toward it, as the
   * hex-bins are, so a place with few projects stays near 1). */
  ratio: number
  /** In the hex-bins' words (layers.ts: 1.5× is higher, 2× much higher). */
  words: 'lower than usual' | 'about usual' | 'higher than usual' | 'much higher than usual'
}

/**
 * How a place's red flags per project compare with the country's, exactly as a hex-bin over it
 * would show: its projects on the map, against the average of the projects the map draws
 * (MappedSites.average, under the same filters).
 */
export function comparison(s: Summary, average: number): Comparison | null {
  if (s.pinnedProjects === 0 || average <= 0) return null
  const ratio = (s.pinnedKinds + SMOOTHING * average) / (s.pinnedProjects + SMOOTHING) / average
  const words =
    ratio >= 2
      ? 'much higher than usual'
      : ratio >= 1.5
        ? 'higher than usual'
        : ratio < 0.75
          ? 'lower than usual'
          : 'about usual'
  return { ratio, words }
}

/** The place's projects, most kinds of red flag first, then the biggest contracts. */
export function mostFlaggedFirst(projectIndexes: readonly number[], projects: Projects): number[] {
  const kinds = (i: number) => redFlagKinds(projects.redFlags[i])
  const award = (i: number) => (Number.isNaN(projects.award[i]) ? 0 : projects.award[i])
  return [...projectIndexes].sort((a, b) => kinds(b) - kinds(a) || award(b) - award(a))
}
