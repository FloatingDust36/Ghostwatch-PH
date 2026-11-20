import { useEffect, useMemo, useState } from 'react'
import type { MapRef } from 'react-map-gl/maplibre'
import type { AreaKind, PublicData } from '../data'
import { focusArea, focusPlaceName, type PlaceFocus } from '../map/focus'
import { LABEL_SIZE } from '../map/layers'
import { bordersInView, useExactBarangayLines, useLevelBorders } from '../map/levelBorders'
import { levelAt } from '../map/levels'
import { declutter, placeLabels } from '../map/placeLabels'
import { describePlace, type PlaceLookup } from '../map/places'
import { appZoom, flyToArea, type View } from '../map/view'
import { areaInView, areaToFocus } from '../state/areaSummary'
import { centerOf, FIT_UP_TO, placeShape } from './useOpenProject'

/** How often, while the map moves, the place under the pin is looked up to load ahead (ms). */
const AHEAD_EVERY_MS = 200
/** How long the map rests before the places around are loaded ahead (ms), and how many. */
const AROUND_AFTER_MS = 400
const AROUND_COUNT = 12

/** The places of a level whose box meets the view, nearest the center first. */
function nearestPlaces(
  places: PublicData['places'],
  level: 'region' | 'province' | 'municipality',
  [west, south, east, north]: number[],
  [lng, lat]: [number, number],
): number[] {
  const list =
    level === 'region'
      ? places.regions
      : level === 'province'
        ? places.provinces
        : places.municipalities
  const seen: [number, number][] = []
  list.forEach((place, index) => {
    const [w, s, e, n] = place.bbox
    if (e < west || w > east || n < south || s > north) return
    seen.push([Math.hypot((w + e) / 2 - lng, (s + n) / 2 - lat), index])
  })
  return seen
    .sort((a, b) => a[0] - b[0])
    .slice(0, AROUND_COUNT)
    .map(([, index]) => index)
}

/**
 * The map's places, shared by the map screen and the report form (one map, ADR 0040): the place
 * in focus (picked, or the one the pin lands on), its name for the pin, the area it is about, the
 * borders of the level in view (exact barangay lines up close), and the names of the level's
 * places.
 */
export function useMapPlaces({
  data,
  lookup,
  map,
  view,
  moving,
  paused = false,
  edges,
}: {
  data: PublicData
  lookup: PlaceLookup | null
  map: MapRef | undefined
  view: View | null
  moving: boolean
  /** While a project's card is open, the pin doesn't move the focus: the project is in focus. */
  paused?: boolean
  /** Room kept free of names at the map's edges: [top, right, bottom, left] pixels. */
  edges: () => [number, number, number, number]
}) {
  // The place picked (any level): its border drawn, the rest faded, until the map leaves it.
  const [focus, setFocus] = useState<PlaceFocus | null>(null)

  /** Fit a place to the screen and focus it once the map lands there. */
  /** Fly to a place, fitted, and outline it; `at` puts the center (the pin) on that spot instead
   * of the place's middle (as "my location" does: the pin on you). */
  const focusPlace = (kind: AreaKind, index: number, at?: [number, number]) => {
    setFocus(null) // the old focus lets go; the new one starts once the map lands
    void placeShape(data, kind, index).then((shape) => {
      if (map && shape) {
        flyToArea(
          map,
          shape.bbox,
          undefined,
          FIT_UP_TO[kind],
          () => setFocus({ kind, index, ...shape, home: centerOf(map) }),
          at,
        )
      }
    })
  }

  // While a picked place is in focus, the pin describes it, whatever the zoom. (A focus set by
  // the pin is the place it describes anyway.)
  const picked = focus && !focus.auto ? focus : null
  const place = useMemo(() => {
    if (picked && lookup) return focusPlaceName(data.places, lookup.barangays, picked)
    return view && lookup ? describePlace(lookup, view.longitude, view.latitude, view.zoom) : null
  }, [view, lookup, picked, data])
  const area = useMemo(() => {
    if (!view) return null
    return picked && lookup
      ? focusArea(data.places, lookup.barangays, picked)
      : areaInView(data.places, lookup, view.longitude, view.latitude, view.zoom)
  }, [view, lookup, picked, data])

  const loadedBorders = useLevelBorders(data, view ? levelAt(view.zoom) : null)
  // At the barangay level, the exact lines once every city around has loaded (ADR 0040).
  const exact = useExactBarangayLines(
    data,
    view && levelAt(view.zoom) === 'barangay' ? [view.longitude, view.latitude] : null,
  )
  const borders = useMemo(() => {
    if (!view) return []
    const level = levelAt(view.zoom)
    if (level === 'barangay' && exact.complete) return exact.chunks
    return bordersInView(loadedBorders, level, [view.longitude, view.latitude])
  }, [loadedBorders, view, exact])

  // The names of the places of the level the map is on, all but the one the pin names (ADR 0040).
  const labels = useMemo(() => {
    if (!view || !map) return []
    const here = area && area.kind !== 'country' ? { kind: area.kind, index: area.index } : null
    const level = levelAt(view.zoom)
    const candidates = placeLabels(
      data.places,
      lookup?.barangays ?? null,
      level,
      [view.longitude, view.latitude],
      here,
    )
    const canvas = map.getMap().getCanvas()
    // How many pixels a small step east spans: at the center, and where each name lands. Their
    // ratio is how much a name drawn there shrinks with the tilt.
    const STEP = 0.01
    const span = (lng: number, lat: number) => {
      const a = map.project([lng, lat])
      const b = map.project([lng + STEP, lat])
      return Math.hypot(b.x - a.x, b.y - a.y)
    }
    const atCenter = span(view.longitude, view.latitude)
    return declutter(
      candidates,
      ([lng, lat]) => {
        const at = map.project([lng, lat])
        if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || atCenter === 0) return null
        return { x: at.x, y: at.y, scale: span(lng, lat) / atCenter }
      },
      LABEL_SIZE[level],
      [canvas.clientWidth, canvas.clientHeight],
      edges(),
    )
    // edges is read fresh each time; it isn't a reason to recompute.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [view, data, lookup, area, map])

  // Borders load ahead of the focus below, so it can start the moment the map stops instead of
  // waiting for a download then (each is fetched once): while the map moves, the place under the
  // pin; once it has stopped, the nearest places of the level in view, where a drag goes next.
  useEffect(() => {
    if (!map || !lookup) return
    const m = map.getMap()
    let last = 0
    const ahead = () => {
      const now = performance.now()
      if (now - last < AHEAD_EVERY_MS) return
      last = now
      const { lng, lat } = m.getCenter()
      const zoom = Math.round(appZoom(m, m.getZoom()))
      const target = areaToFocus(data.places, lookup, lng, lat, zoom)
      if (target) void placeShape(data, target.kind, target.index)
    }
    let waiting: ReturnType<typeof setTimeout> | undefined
    const around = () => {
      clearTimeout(waiting)
      waiting = setTimeout(() => {
        const level = levelAt(Math.round(appZoom(m, m.getZoom())))
        if (level === 'country' || level === 'barangay') return // barangays come with their city
        const { lng, lat } = m.getCenter()
        for (const index of nearestPlaces(data.places, level, m.getBounds().toArray().flat(), [
          lng,
          lat,
        ])) {
          void placeShape(data, level, index)
        }
      }, AROUND_AFTER_MS)
    }
    m.on('move', ahead)
    m.on('moveend', around)
    around()
    return () => {
      clearTimeout(waiting)
      m.off('move', ahead)
      m.off('moveend', around)
    }
  }, [map, lookup, data])

  // With no place picked, the place the pin lands on is put in focus, and the focus follows the
  // pin. Not over the sea, nor while paused.
  useEffect(() => {
    if (!view || moving || (focus && !focus.auto)) return
    const target = paused
      ? null
      : areaToFocus(data.places, lookup, view.longitude, view.latitude, view.zoom)
    if (!target) {
      if (focus) setFocus(null)
      return
    }
    if (focus && focus.kind === target.kind && focus.index === target.index) return
    let stale = false
    void placeShape(data, target.kind, target.index).then((shape) => {
      if (stale || !shape) return
      const next: PlaceFocus = {
        kind: target.kind,
        index: target.index,
        ...shape,
        home: [view.longitude, view.latitude],
        auto: true,
      }
      // A place picked meanwhile keeps its focus.
      setFocus((current) => (current && !current.auto ? current : next))
    })
    return () => {
      stale = true
    }
  }, [view, moving, focus, paused, data, lookup])

  return { focus, setFocus, focusPlace, picked, place, area, borders, labels }
}
