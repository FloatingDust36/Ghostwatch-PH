import { useEffect, useMemo } from 'react'
import { Layer, Source } from 'react-map-gl/maplibre'
import type { MapColors } from './colors'
import type { PlaceFocus } from './focus'
import { focusFeatures } from './focusShape'

/**
 * The veil over everything outside the place in focus (a region, province, city or municipality,
 * or barangay), on the basemap. Its border is drawn with the projects (layers.ts), so the hex-bins
 * can't hide it.
 */
export function AreaFocus({ focus, colors }: { focus: PlaceFocus | null; colors: MapColors }) {
  const outline = focus?.outline ?? null
  const features = useMemo(() => (outline ? focusFeatures(outline) : null), [outline])
  useEffect(() => {
    // Dev builds only: lets browser tests see which place is in focus.
    if (import.meta.env.DEV && window.__ghostwatch) {
      window.__ghostwatch.focused = focus ? { kind: focus.kind, index: focus.index } : null
    }
  }, [focus])
  if (!features) return null
  return (
    <Source id="area-focus" type="geojson" data={features}>
      <Layer
        id="area-focus-veil"
        type="fill"
        filter={['==', ['get', 'part'], 'veil']}
        paint={{ 'fill-color': colors.focusVeil, 'fill-opacity': colors.focusVeilOpacity }}
      />
    </Source>
  )
}
