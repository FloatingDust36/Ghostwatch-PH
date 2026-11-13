import 'maplibre-gl/dist/maplibre-gl.css'
import * as maplibre from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Theme } from '../theme/theme'

// MapLibre finds its worker next to its own file, which Vite's dependency bundling moves; point it
// at the worker explicitly (as OpenFreeMap's Vite instructions say). `?worker&url` makes Vite
// treat the file as a worker: no dev client injected into it, and bundled in production builds.
maplibre.setWorkerUrl(workerUrl)

/** The configured MapLibre: every map passes this as react-map-gl's mapLib. */
export { maplibre }

/** Our quiet basemap styles (design.md "Basemap"). */
export const STYLES: Record<Theme, string> = {
  light: '/map-styles/bright-quiet.json',
  dark: '/map-styles/bright-dark.json',
}

/** The same looks with roads and OpenStreetMap's place and street names, for the report form,
 * where a reporter pins the exact spot (make_styles.py). */
export const STREET_STYLES: Record<Theme, string> = {
  light: '/map-styles/bright-quiet-streets.json',
  dark: '/map-styles/bright-dark-streets.json',
}
