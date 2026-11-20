import type { MapRef } from 'react-map-gl/maplibre'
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

/** The Philippines plus some sea, [west, south, east, north]: where "my location" counts as here. */
export const MAX_BOUNDS: [number, number, number, number] = [109, -1, 135, 26]

/** The national view opens flat and north up, the whole country as on a paper map. */
export const NATIONAL_ANGLE = { pitch: 0, bearing: 0 }

/** The tilt a flight to a place or a project lands at (as in the design explorations), so
 * heights read at once. */
export const PLACE_TILT = { pitch: 55, bearing: -18 }

/** The map's id, for reaching it with react-map-gl's useMap() from outside the map. */
export const MAP_ID = 'projects'

/** Flight to a chosen city or municipality (design.md motion: 2600 ms), none when motion is reduced. */
export function flightDuration(): number {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 2600
}

/*
 * GhostWatch's zoom scale. 0 is the whole Philippines just fitting the screen, whatever the device;
 * each step up is twice as close, to MAX_ZOOM (a single street). The levels (levels.ts), the zoom
 * bar, and shared links all use it, so a zoom means the same share of the country on a phone and
 * on a wide monitor. MapLibre's own zoom is this plus the screen's countryZoom.
 */
export const MAX_ZOOM = 15

/** Space kept around the country at zoom 0, in pixels. */
const COUNTRY_PADDING = 16
const TILE_SIZE = 512 // MapLibre's world is 512 pixels across at its zoom 0

const mercatorY = (lat: number) =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360

/**
 * The MapLibre zoom at which the whole country fits a screen this size, seen from above at the
 * bearing flights land at (ADR 0017; as MapLibre's cameraForBounds would fit it). Flat and north
 * up, the country fits with a little room to spare.
 */
export function countryZoom(width: number, height: number): number {
  const [west, south, east, north] = PHILIPPINES
  const across = (east - west) / 360
  const down = mercatorY(south) - mercatorY(north)
  const angle = (Math.abs(PLACE_TILT.bearing) * Math.PI) / 180
  const wide = across * Math.cos(angle) + down * Math.sin(angle)
  const tall = across * Math.sin(angle) + down * Math.cos(angle)
  const fit = Math.min(
    (width - 2 * COUNTRY_PADDING) / (TILE_SIZE * wide),
    (height - 2 * COUNTRY_PADDING) / (TILE_SIZE * tall),
  )
  return Math.log2(fit)
}

/** The center of the national view: the middle of the country's box, as a fit centers it. */
export function nationalCenter(): { longitude: number; latitude: number } {
  const [west, south, east, north] = PHILIPPINES
  const y = (mercatorY(south) + mercatorY(north)) / 2
  const latitude = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI
  return { longitude: (west + east) / 2, latitude }
}

/** Whether a view is the national view the map opens on: the whole country, flat, north up. */
export function isNationalView(view: View): boolean {
  const { longitude, latitude } = nationalCenter()
  return (
    view.zoom === 0 &&
    Math.round(view.pitch) === NATIONAL_ANGLE.pitch &&
    Math.round(view.bearing) === NATIONAL_ANGLE.bearing &&
    Math.abs(view.longitude - longitude) < 1e-4 &&
    Math.abs(view.latitude - latitude) < 1e-4
  )
}

interface Sized {
  getContainer(): HTMLElement
}
const countryZoomOf = (map: Sized) => {
  const container = map.getContainer()
  return countryZoom(container.clientWidth, container.clientHeight)
}

/** MapLibre's zoom for a GhostWatch zoom on this map. */
export const mapZoom = (map: Sized, zoom: number) => countryZoomOf(map) + zoom

/** The GhostWatch zoom for MapLibre's zoom on this map. */
export const appZoom = (map: Sized, zoom: number) => zoom - countryZoomOf(map)

/**
 * Below this zoom, projects are grouped into hex-bins; at or above it (the barangay level), one
 * column each. Single columns are 40 m wide: any further out, they'd be thinner than a pixel.
 */
export const COLUMNS_FROM_ZOOM = 8

type Padding = number | { top: number; bottom: number; left: number; right: number }

const TILT_ZOOM_GAIN = 0.5

/**
 * Fly to a city or municipality so it fills the screen. Fitted as if the map were flat, then tilted: a fit at the
 * tilt itself leaves the place small, with miles of map beyond it.
 */
export function flyToArea(
  map: MapRef,
  bbox: [number, number, number, number],
  padding: Padding = 24,
  maxZoom = 9,
  /** Called once the flight has landed (not when it starts, nor when an earlier one is cut short). */
  onArrive?: () => void,
  /** Land with the center here instead of the area's middle (the zoom still fits the area). */
  at?: [number, number],
) {
  const camera = map.cameraForBounds(bbox, { padding, pitch: 0, bearing: PLACE_TILT.bearing })
  if (!camera?.center) return
  const duration = flightDuration()
  const fit = (camera.zoom ?? Infinity) + TILT_ZOOM_GAIN
  // Starting this flight stops any earlier one, which reports its end from wherever it was; so
  // listen only after it has started.
  map.flyTo({
    center: at ?? camera.center,
    // Tilted, the place is foreshortened top to bottom, so it fits a little closer than flat.
    // Then down to a whole step (design.md "Zoom scale"), so all of the place still fits.
    zoom: mapZoom(map, Math.floor(appZoom(map, Math.min(fit, mapZoom(map, maxZoom))) + 1e-6)),
    ...PLACE_TILT,
    duration,
  })
  if (!onArrive) return
  if (duration === 0) onArrive()
  else map.getMap().once('moveend', onArrive)
}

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

/** Hex-bin size for a zoom level: about the same size on screen at every zoom, and still halving
 * through zoom 7 (250 m), so the last hex-bins are close to the columns that replace them. */
export function hexRadiusMeters(zoom: number): number {
  if (zoom < 1) return 16000
  if (zoom < 2) return 8000
  if (zoom < 3) return 4000
  if (zoom < 5) return 2000
  if (zoom < 6) return 1000
  if (zoom < 7) return 500
  return 250
}

/** A single column's radius: wider just after the hex-bins (zoom 8: 80 m, about 8 px or more), so
 * a project never looks like a hairline, then its true 40 m from zoom 10. */
export function columnRadiusMeters(zoom: number): number {
  if (zoom < 9) return 80
  if (zoom < 10) return 56
  return 40
}
