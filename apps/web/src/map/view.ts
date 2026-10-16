import type { MapSearch } from '../state/mapSearch'

export interface View {
  longitude: number
  latitude: number
  zoom: number
  pitch: number
  bearing: number
}

/** The whole Philippines, [west, south, east, north]: the national view fits this. */
export const PHILIPPINES: [number, number, number, number] = [116.9, 4.6, 126.6, 21.1]

/** How far the camera may go, [west, south, east, north]: the Philippines plus some sea. */
export const MAX_BOUNDS: [number, number, number, number] = [109, -1, 135, 26]

/** The tilt every view opens with (as in the design explorations), so heights read at once. */
export const OPENING_TILT = { pitch: 55, bearing: -18 }

/** The map's id, for reaching it with react-map-gl's useMap() from outside the map. */
export const MAP_ID = 'projects'

/** Flight to a chosen town (design.md motion: 2600 ms), none when motion is reduced. */
export function flightDuration(): number {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 2600
}

/** Below this zoom, projects are grouped into hex-bins; at or above it, one column each. */
export const COLUMNS_FROM_ZOOM = 9

/** The view stored in a shared link, or undefined if the link has none (or an incomplete one). */
export function viewFromSearch(search: MapSearch): View | undefined {
  const { lat, lng, zoom } = search
  if (lat === undefined || lng === undefined || zoom === undefined) return undefined
  return {
    latitude: lat,
    longitude: lng,
    zoom,
    pitch: search.pitch ?? 0,
    bearing: search.bearing ?? 0,
  }
}

const round = (value: number, digits: number) => Number(value.toFixed(digits))

/** The URL form of a view: rounded so links stay short (5 decimals ≈ 1 m). */
export function searchFromView(
  view: View,
): Pick<MapSearch, 'lat' | 'lng' | 'zoom' | 'pitch' | 'bearing'> {
  const bearing = ((((view.bearing + 180) % 360) + 360) % 360) - 180
  return {
    lat: round(view.latitude, 5),
    lng: round(view.longitude, 5),
    zoom: round(view.zoom, 2),
    pitch: Math.round(view.pitch),
    bearing: Math.round(bearing),
  }
}

/** Hex-bin size for a zoom level: about the same size on screen at every zoom. */
export function hexRadiusMeters(zoom: number): number {
  if (zoom < 6) return 16000
  if (zoom < 7) return 8000
  if (zoom < 8) return 4000
  return 2000
}
