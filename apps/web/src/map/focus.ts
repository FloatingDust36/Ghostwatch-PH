import type { AreaKind, Barangay, Outline, Places, Sites } from '../data'
import type { Area } from '../state/areaSummary'
import { LEVEL_FROM_ZOOM, type Level } from './levels'
import { insideOutline, municipalityName, provinceName, regionName, type PlaceName } from './places'

/**
 * The place in focus: picked in search, "my location", or as where a project with no map point is;
 * or, when none is picked, the place the center pin lands on. `index` is into places.regions,
 * places.provinces, places.municipalities, or barangays.json.
 */
export interface Focus {
  kind: AreaKind
  index: number
}

/** The level above each kind: zooming out past it lets the focus go. */
const PARENT: Record<AreaKind, Level> = {
  region: 'country',
  province: 'region',
  municipality: 'province',
  barangay: 'municipality',
}

/** Whether a site row is in the place in focus (true for every site when nothing is). */
export function inFocus(sites: Sites, row: number, focus: Focus | null): boolean {
  if (focus === null) return true
  switch (focus.kind) {
    case 'region':
      return sites.region[row] === focus.index
    case 'province':
      return sites.province[row] === focus.index
    case 'municipality':
      return sites.municipality[row] === focus.index
    case 'barangay':
      return sites.barangay[row] === focus.index
  }
}

/** A place in focus, with what is needed to tell when the map has left it. */
export interface PlaceFocus extends Focus {
  /** Its border (null if the snapshot has none: then its box stands in). */
  outline: Outline | null
  bbox: [number, number, number, number]
  /** Where the map's center was when the focus started (the fit may not center on the place). */
  home: [number, number]
  /** Set by the center pin landing, not picked: it follows the pin to the next place. */
  auto?: boolean
}

/**
 * Whether a site keeps its full color: inside the place in focus, or one of the open project's
 * sites (while its card is open, the project is what is in focus).
 */
export function keepsColor(
  sites: Sites,
  row: number,
  focus: Focus | null,
  openProject: number | null = null,
): boolean {
  return inFocus(sites, row, focus) || sites.project[row] === openProject
}

/**
 * Whether the map has moved away from the place in focus: its center moved and is now outside the
 * place's border, or the view zoomed out past the level above the place (levels.ts). Until the
 * center moves, the focus holds even if the fit left it just outside (a C-shaped place).
 */
export function leftFocus(
  focus: PlaceFocus,
  view: { longitude: number; latitude: number; zoom: number },
): boolean {
  if (view.zoom < LEVEL_FROM_ZOOM[PARENT[focus.kind]]) return true
  const [homeLng, homeLat] = focus.home
  const moved =
    Math.abs(view.longitude - homeLng) > 1e-6 || Math.abs(view.latitude - homeLat) > 1e-6
  if (!moved) return false
  if (focus.outline) return !insideOutline(view.longitude, view.latitude, focus.outline)
  const [west, south, east, north] = focus.bbox
  return (
    view.longitude < west || view.longitude > east || view.latitude < south || view.latitude > north
  )
}

/** The place in focus as the area summary's area (the summary covers it while it's in focus). */
export function focusArea(places: Places, barangays: readonly Barangay[], focus: Focus): Area {
  switch (focus.kind) {
    case 'region':
      return { kind: 'region', index: focus.index, name: regionName(places, focus.index) }
    case 'province':
      return {
        kind: 'province',
        index: focus.index,
        name: provinceName(places.provinces[focus.index].name),
      }
    case 'municipality':
      return {
        kind: 'municipality',
        index: focus.index,
        name: municipalityName(places.municipalities[focus.index].name),
      }
    case 'barangay': {
      const b = barangays[focus.index]
      return {
        kind: 'barangay',
        index: focus.index,
        municipality: b.municipality,
        name: `Brgy. ${b.name}`,
      }
    }
  }
}

/** What the center pin says while a place is in focus: the place, with what it's in. */
export function focusPlaceName(
  places: Places,
  barangays: readonly Barangay[],
  focus: Focus,
): PlaceName {
  const townLine = (m: number) => {
    const entry = places.municipalities[m]
    return `${municipalityName(entry.name)}, ${provinceName(places.provinces[entry.province].name)}`
  }
  switch (focus.kind) {
    case 'region':
      return { primary: regionName(places, focus.index), secondary: 'Philippines', onLand: true }
    case 'province': {
      const province = places.provinces[focus.index]
      return {
        primary: provinceName(province.name),
        secondary: regionName(places, province.region),
        onLand: true,
      }
    }
    case 'municipality': {
      const entry = places.municipalities[focus.index]
      return {
        primary: municipalityName(entry.name),
        secondary: provinceName(places.provinces[entry.province].name),
        onLand: true,
      }
    }
    case 'barangay': {
      const b = barangays[focus.index]
      return { primary: `Brgy. ${b.name}`, secondary: townLine(b.municipality), onLand: true }
    }
  }
}
