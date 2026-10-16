import 'maplibre-gl/dist/maplibre-gl.css'

import { MapboxOverlay, type MapboxOverlayProps } from '@deck.gl/mapbox'
import * as maplibre from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useMemo, useState } from 'react'
import Map, { useControl, type ViewStateChangeEvent } from 'react-map-gl/maplibre'
import type { Theme } from '../theme/theme'
import { readMapColors } from './colors'
import { projectLayers, type MappedPoints } from './layers'
import {
  COLUMNS_FROM_ZOOM,
  hexRadiusMeters,
  MAX_BOUNDS,
  OPENING_TILT,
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
    __ghostwatch?: { overlay: MapboxOverlay; readyAt?: number }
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

// Re-render only when the zoom crosses a layer boundary, not on every frame of a gesture.
const zoomBucket = (zoom: number) =>
  zoom >= COLUMNS_FROM_ZOOM ? 'columns' : `hexes-${hexRadiusMeters(zoom)}`

export function ProjectMap({
  mapped,
  theme,
  initialView,
  onViewChange,
}: {
  mapped: MappedPoints
  theme: Theme
  initialView: View | undefined
  onViewChange: (view: View) => void
}) {
  const [zoom, setZoom] = useState(initialView?.zoom ?? 5)
  // The theme is already applied to the page here, so the tokens read are the new theme's.
  const colors = useMemo(() => readMapColors(theme), [theme])
  const layers = useMemo(
    () => projectLayers({ mapped, zoom, colors, theme }),
    [mapped, zoom, colors, theme],
  )

  const track = (event: ViewStateChangeEvent) => {
    const next = event.viewState.zoom
    if (zoomBucket(next) !== zoomBucket(zoom)) setZoom(next)
  }

  return (
    <Map
      mapLib={maplibre} // the configured copy, never a second one react-map-gl loads itself
      initialViewState={
        initialView ?? {
          bounds: PHILIPPINES,
          fitBoundsOptions: { padding: 24 },
          ...OPENING_TILT,
        }
      }
      maxBounds={MAX_BOUNDS}
      mapStyle={STYLES[theme]}
      onLoad={(event) => {
        // Fit the country again now that the tilt is known: fitting flat and then tilting
        // leaves it small, with empty sea above.
        if (!initialView) {
          event.target.fitBounds(PHILIPPINES, { ...OPENING_TILT, padding: 16, duration: 0 })
        }
        setZoom(event.target.getZoom())
      }}
      onMove={track}
      onMoveEnd={(event) => onViewChange(event.viewState)}
      maxPitch={70}
      attributionControl={{ compact: true }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <DeckOverlay
        layers={layers}
        getCursor={({ isHovering, isDragging }) =>
          isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'
        }
        onAfterRender={() => {
          if (import.meta.env.DEV && window.__ghostwatch && !window.__ghostwatch.readyAt) {
            window.__ghostwatch.readyAt = performance.now()
          }
        }}
      />
    </Map>
  )
}
