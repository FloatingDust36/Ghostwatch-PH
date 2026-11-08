import 'maplibre-gl/dist/maplibre-gl.css'

import type { PickingInfo } from '@deck.gl/core'
import { MapboxOverlay, type MapboxOverlayProps } from '@deck.gl/mapbox'
import * as maplibre from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { levelAt } from './levels'
import { projectLayers, type MappedSites } from './layers'
import { MyLocation } from './MyLocation'
import { ZoomControl } from './ZoomControl'
import { LEVEL_FROM_ZOOM, type Level } from './levels'
import {
  appZoom,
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

// MapLibre finds its worker next to its own file, which Vite's dependency bundling moves; point it
// at the worker explicitly (as OpenFreeMap's Vite instructions say). `?worker&url` makes Vite
// treat the file as a worker: no dev client injected into it, and bundled in production builds.
maplibre.setWorkerUrl(workerUrl)

const STYLES: Record<Theme, string> = {
  light: '/map-styles/bright-quiet.json',
  dark: '/map-styles/bright-dark.json',
}

declare global {
  interface Window {
    /** Dev builds only: lets browser tests and performance checks reach the map. */
    __ghostwatch?: {
      overlay: MapboxOverlay
      readyAt?: number
      focused?: { kind: AreaKind; index: number } | null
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

/** The basemap's place names, and the level each starts at (design.md "Zoom levels"). */
const LABEL_LEVELS: [string, Level][] = [
  ['label_town', 'province'],
  ['label_village', 'barangay'],
]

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
  `${zoom >= COLUMNS_FROM_ZOOM ? 'columns' : `hexes-${hexRadiusMeters(zoom)}`}-${levelAt(zoom)}`

export function ProjectMap({
  mapped,
  theme,
  initialView,
  onMoveStart,
  onViewChange,
  onNotice,
  locateSignal,
  selected,
  onPickSite,
  onPickNothing,
  focus = null,
  borders,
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
  const layers = useMemo(
    () =>
      projectLayers({
        mapped,
        zoom,
        colors,
        theme,
        selected,
        focus,
        focusOutline: focus?.outline,
        borders,
        center,
      }),
    [mapped, zoom, colors, theme, selected, focus, borders, center],
  )

  const pick = (info: PickingInfo) => {
    // The columns' data is a typed array, which deck.gl doesn't return as info.object; its
    // position (info.index) leads back to the site.
    if (info.layer?.id === 'project-columns' && info.index >= 0) {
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

  // The basemap's place names follow the levels, which depend on the screen's size. A theme swap
  // restyles the map, so they are set again after every style change (only when they differ, as
  // setting them is itself a style change).
  useEffect(() => {
    const map = mapRef?.getMap()
    if (!map) return
    const apply = () => {
      for (const [id, level] of LABEL_LEVELS) {
        const layer = map.getLayer(id)
        const from = country + LEVEL_FROM_ZOOM[level]
        if (layer && layer.minzoom !== from) map.setLayerZoomRange(id, from, 24)
      }
    }
    apply()
    map.on('styledata', apply)
    return () => {
      map.off('styledata', apply)
    }
  }, [mapRef, country])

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
      mapStyle={STYLES[theme]}

      onRender={(event) => {
        if (reported.current) return
        reported.current = true
        // Already moving (the style arrived late, after a click or flight began): that move's end
        // reports instead, and nothing may settle it halfway.
        if (!event.target.isMoving()) report(event.target)
      }}
      onMoveStart={moveStart}
      onDragStart={onMoveStart}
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
      <ZoomControl />
      <NavigationControl position="top-right" showZoom={false} visualizePitch />
      <MyLocation onNotice={onNotice} startSignal={locateSignal} />
      <DeckOverlay
        layers={layers}
        onClick={pick}
        // Zoomed out, columns are only a few pixels wide: a click this close still selects one.
        pickingRadius={6}
        getCursor={({ isHovering, isDragging }) =>
          isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'
        }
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
