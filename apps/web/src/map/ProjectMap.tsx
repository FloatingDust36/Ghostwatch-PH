import type { PickingInfo } from '@deck.gl/core'
import { MapboxOverlay, type MapboxOverlayProps } from '@deck.gl/mapbox'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Map, {
  NavigationControl,
  useControl,
  useMap,
  type ViewStateChangeEvent,
} from 'react-map-gl/maplibre'
import type { AreaKind } from '../data'
import type { Theme } from '../theme/theme'
import { readMapColors } from './colors'
import type { PlaceFocus } from './focus'
import type { BorderChunk } from './levelBorders'
import type { PlaceLabel } from './placeLabels'
import { levelAt } from './levels'
import {
  projectLayers,
  REPORT_MARK_LAYERS,
  type Handoff,
  type MappedSites,
  type ReportMark,
} from './layers'
import { maplibre, STYLES } from './maplibre'
import { MyLocation } from './MyLocation'
import { ZoomControl } from './ZoomControl'
import type { Level } from './levels'
import {
  appZoom,
  columnRadiusMeters,
  COLUMNS_FROM_ZOOM,
  countryZoom,
  hexRadiusMeters,
  MAP_ID,
  mapZoom,
  MAX_ZOOM,
  nationalCenter,
  NATIONAL_ANGLE,
  PHILIPPINES,
  type View,
} from './view'

declare global {
  interface Window {
    /** Dev builds only: lets browser tests and performance checks reach the map. */
    __ghostwatch?: {
      overlay: MapboxOverlay
      readyAt?: number
      focused?: { kind: AreaKind; index: number } | null
      /** Carry out one of Ghost's actions (A18), as its loop does. */
      ghost?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>
    }
  }
}

/** deck.gl drawn on its own canvas over MapLibre; independent of the basemap style. */
function DeckOverlay(props: MapboxOverlayProps) {
  const overlay = useControl(() => new MapboxOverlay(props))
  overlay.setProps(props)
  useEffect(() => {
    if (import.meta.env.DEV) window.__ghostwatch = { ...window.__ghostwatch, overlay }
  }, [overlay])
  return null
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/** How far from a whole step a zoom may be and still count as on it (rounding, resizes). */
const ZOOM_STEP_SLACK = 0.01
/** Marks the easing that settles the zoom on a whole step: a zoom, so the pin doesn't lift. */
const SETTLING = 'settlingZoom'
const settleDuration = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 250

/**
 * Replaces MapLibre's own limits: the map's center stays over the Philippines (its edges may show
 * sea beyond), and the zoom stays between GhostWatch's 0 and MAX_ZOOM. `country` gives MapLibre's
 * zoom at GhostWatch's 0 for the screen right now.
 */
const keepHome = (country: () => number) => (center: maplibre.LngLat, zoom: number) => {
  const [west, south, east, north] = PHILIPPINES
  return {
    center: new maplibre.LngLat(clamp(center.lng, west, east), clamp(center.lat, south, north)),
    zoom: clamp(zoom, country(), country() + MAX_ZOOM),
  }
}

// Re-render only when the zoom crosses a layer boundary, not on every frame of a gesture.
const zoomBucket = (zoom: number) =>
  `${zoom >= COLUMNS_FROM_ZOOM ? `columns-${columnRadiusMeters(zoom)}` : `hexes-${hexRadiusMeters(zoom)}`}-${levelAt(zoom)}`

/** How long the hand-off between hex-bins and single columns takes (ADR 0040); shorter, and only
 * a crossfade, when the device asks for less motion. */
const HANDOFF_MS = 600
const HANDOFF_REDUCED_MS = 250

/**
 * The hand-off in progress when the map crosses between hex-bins and single columns: each frame
 * of it, how far along it is. Null when nothing is handing off (and on the first draw).
 */
function useHandoff(grouped: boolean): Handoff | null {
  const [handoff, setHandoff] = useState<Handoff | null>(null)
  const was = useRef(grouped)
  // Before the browser paints the crossing, so the new layer never shows at full size first.
  useLayoutEffect(() => {
    if (was.current === grouped) return
    was.current = grouped
    const fadeOnly = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const duration = fadeOnly ? HANDOFF_REDUCED_MS : HANDOFF_MS
    const toColumns = !grouped
    let start: number | null = null
    setHandoff({ t: 0, toColumns, fadeOnly })
    let frame = 0
    const step = (now: number) => {
      start ??= now
      const t = Math.min((now - start) / duration, 1)
      setHandoff(t < 1 ? { t, toColumns, fadeOnly } : null)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [grouped])
  return handoff
}

export function ProjectMap({
  mapped,
  theme,
  initialView,
  onMoveStart,
  onViewChange,
  onNotice,
  locateSignal,
  onArrive,
  selected,
  onPickSite,
  onPickNothing,
  focus = null,
  borders,
  labels,
  labelLevel,
  styles = STYLES,
  onDrag,
  compact = false,
  reportMarks,
  onPickReports,
  children,
}: {
  mapped: MappedSites
  theme: Theme
  initialView: View | undefined
  onMoveStart: () => void
  onViewChange: (view: View) => void
  onNotice: (message: string) => void
  /** Increase to start "my location" from outside the map. */
  locateSignal: number
  /** Where the map goes on "my location"'s first fix (MyLocation). */
  onArrive?: (here: { lng: number; lat: number }) => void
  /** The open project's site in view (a site row), or null. */
  selected: number | null
  /** A column was clicked: its site row and where on screen it was. */
  onPickSite: (site: number, at: { x: number; y: number }) => void
  /** The map was clicked away from any project. */
  onPickNothing: () => void
  /** The place in focus: its border is drawn, and columns outside it fade back. */
  focus?: PlaceFocus | null
  /** The outlines of the zoom's level to draw now (levelBorders.ts). */
  borders?: BorderChunk[]
  /** The names of the places of the level the map is on (placeLabels.ts). */
  labels?: PlaceLabel[]
  labelLevel?: Level
  /** The basemap's two looks (the report form's keep roads and street names). */
  styles?: Record<Theme, string>
  /** A person dragged the map (not a flight or a settling zoom). */
  onDrag?: () => void
  /** A small map (the report form's): the zoom bar without its list of levels. */
  compact?: boolean
  /** The sites of projects with published citizen reports, marked with how many. */
  reportMarks?: ReportMark[]
  /** A report mark was clicked: its project (an index into the projects). */
  onPickReports?: (project: number) => void
  /** Things placed on the map itself (markers). */
  children?: ReactNode
}) {
  const [zoom, setZoom] = useState(initialView?.zoom ?? 0) // GhostWatch's zoom (view.ts)
  // Where the map is, for grouping only nearby sites when zoomed in (kept from the last move's
  // end, or the last zoom step crossed: not every frame).
  const [center, setCenter] = useState<[number, number]>(() =>
    initialView
      ? [initialView.longitude, initialView.latitude]
      : [nationalCenter().longitude, nationalCenter().latitude],
  )
  // MapLibre's zoom at GhostWatch's 0 for this screen; the map fills the window.
  const [country, setCountry] = useState(() => countryZoom(window.innerWidth, window.innerHeight))
  // MapLibre takes the limits once, when the map is made; they read the current screen's zoom.
  const countryNow = useRef(country)
  useEffect(() => {
    countryNow.current = country
  }, [country])
  const [constrain] = useState(() => keepHome(() => countryNow.current))
  const { [MAP_ID]: mapRef } = useMap()
  // The theme is already applied to the page here, so the tokens read are the new theme's.
  const colors = useMemo(() => readMapColors(theme), [theme])
  const handoff = useHandoff(zoom < COLUMNS_FROM_ZOOM)
  // The project column under the pointer (it is highlighted, card open or not).
  const [hovered, setHovered] = useState<number | null>(null)
  const layers = useMemo(
    () =>
      projectLayers({
        mapped,
        zoom,
        colors,
        theme,
        selected,
        hovered,
        focus,
        focusOutline: focus?.outline,
        borders,
        center,
        labels,
        labelLevel,
        handoff,
        reportMarks,
      }),
    [
      mapped,
      zoom,
      colors,
      theme,
      selected,
      hovered,
      focus,
      borders,
      center,
      labels,
      labelLevel,
      handoff,
      reportMarks,
    ],
  )

  const pick = (info: PickingInfo) => {
    // The columns' data is a typed array, which deck.gl doesn't return as info.object; its
    // position (info.index) leads back to the site.
    if (info.layer && REPORT_MARK_LAYERS.includes(info.layer.id) && info.object) {
      onPickReports?.(mapped.sites.project[(info.object as ReportMark).row])
    } else if (info.layer?.id === 'project-columns' && info.index >= 0) {
      onPickSite(mapped.index[info.index], { x: info.x, y: info.y })
    } else if (info.layer?.id.startsWith('project-hexes') && info.coordinate) {
      // A grouped area: zoom in until its projects show as single columns.
      const [lng, lat] = info.coordinate
      mapRef?.easeTo({
        center: [lng, lat],
        zoom: mapZoom(mapRef, COLUMNS_FROM_ZOOM + 2),
        duration: 900,
      })
    } else {
      onPickNothing()
    }
  }

  const track = (event: ViewStateChangeEvent) => {
    const next = appZoom(event.target, event.viewState.zoom)
    if (zoomBucket(next) !== zoomBucket(zoom)) {
      setZoom(next)
      setCenter([event.viewState.longitude, event.viewState.latitude])
    }
  }

  /** Tell the app the view, in GhostWatch's zoom rather than MapLibre's. */
  const report = (map: maplibre.Map) => {
    const center = map.getCenter()
    const next = appZoom(map, map.getZoom())
    // The zoom moves in whole steps (design.md "Zoom scale"): a scroll or pinch that stops in
    // between settles on the nearest one, around the center; that settling reports the view.
    const whole = clamp(Math.round(next), 0, MAX_ZOOM)
    if (Math.abs(next - whole) > ZOOM_STEP_SLACK) {
      // Just after this move's end event, not inside it: an ease started from inside the end of
      // another ease is cut short.
      setTimeout(() => {
        // A move started in the meantime (a click, a flight) settles itself when it ends.
        if (map.isMoving()) return
        map.easeTo({ zoom: mapZoom(map, whole), duration: settleDuration() }, { [SETTLING]: true })
      })
      return
    }
    setZoom(whole) // on the step (a pixel's difference in size can leave it a hair off)
    setCenter([center.lng, center.lat])
    onViewChange({
      longitude: center.lng,
      latitude: center.lat,
      zoom: whole,
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    })
  }

  // The opening view, told to the app on the map's first frame: its "load" event waits for every
  // basemap tile, which can take many seconds, and the pin, summary, and link shouldn't.
  const reported = useRef(false)

  // The pin lifts only when the spot it marks is being changed: a drag, or a flight (which has no
  // originalEvent). Zooming and rotating keep the center where it is, so the pin stays put.
  const moveStart = (event: { originalEvent?: unknown; [SETTLING]?: boolean }) => {
    if (!event.originalEvent && !event[SETTLING]) onMoveStart()
  }

  return (
    <Map
      id={MAP_ID}
      mapLib={maplibre} // the configured copy, never a second one react-map-gl loads itself
      // Opens on a whole zoom step: the link's (rounded), or the national view at 0.
      initialViewState={
        initialView
          ? { ...initialView, zoom: country + clamp(Math.round(initialView.zoom), 0, MAX_ZOOM) }
          : { ...nationalCenter(), zoom: country, ...NATIONAL_ANGLE }
      }
      // From the whole country (GhostWatch's 0) to a single street, on any screen.
      minZoom={country}
      maxZoom={country + MAX_ZOOM}
      transformConstrain={constrain}
      onResize={(event) => {
        const container = event.target.getContainer()
        setCountry(countryZoom(container.clientWidth, container.clientHeight))
        report(event.target)
      }}
      mapStyle={styles[theme]}

      onRender={(event) => {
        if (reported.current) return
        reported.current = true
        // Already moving (the style arrived late, after a click or flight began): that move's end
        // reports instead, and nothing may settle it halfway.
        if (!event.target.isMoving()) report(event.target)
      }}
      onMoveStart={moveStart}
      onDragStart={() => {
        const canvas = mapRef?.getCanvas()
        if (canvas) canvas.style.cursor = '' // the map's own "grabbing" while it moves
        onMoveStart()
        onDrag?.()
      }}
      onMove={track}
      onMoveEnd={(event) => report(event.target)}
      // Zoom around the center, so zooming never moves the spot the pin marks.
      scrollZoom={{ around: 'center' }}
      touchZoomRotate={{ around: 'center' }}
      doubleClickZoom={false}
      onDblClick={(event) => {
        const map = event.target
        map.easeTo({ zoom: map.getZoom() + (event.originalEvent.shiftKey ? -1 : 1) })
      }}
      maxPitch={70}
      attributionControl={{ compact: true }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <ZoomControl compact={compact} />
      <NavigationControl position="top-right" showZoom={false} visualizePitch />
      <MyLocation onNotice={onNotice} startSignal={locateSignal} onArrive={onArrive} />
      <DeckOverlay
        layers={layers}
        onClick={pick}
        // Zoomed out, columns are only a few pixels wide: a click this close still selects one.
        pickingRadius={6}
        // The overlay draws on the map's canvas, so the map's cursor is the one shown: a pointing
        // hand over anything that opens (a column, a hex-bin, a report mark), else the map's grab.
        onHover={(info) => {
          const canvas = mapRef?.getCanvas()
          if (canvas) canvas.style.cursor = info.picked ? 'pointer' : ''
          setHovered(info.picked && info.layer?.id === 'project-columns' ? info.index : null)
        }}
        onAfterRender={() => {
          if (import.meta.env.DEV && window.__ghostwatch && !window.__ghostwatch.readyAt) {
            window.__ghostwatch.readyAt = performance.now()
          }
        }}
      />
      {children}
    </Map>
  )
}
