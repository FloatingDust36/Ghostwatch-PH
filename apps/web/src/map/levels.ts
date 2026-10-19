/**
 * The levels of Philippine geography the map describes, smallest last, and the zoom each starts
 * at (GhostWatch's zoom, view.ts: 0 is the whole country on any screen). The center pin, the area summary, the "not pinned" badge, the focus, and the map's labels all
 * follow this one ladder, so they always talk about the same place (design.md "Zoom levels").
 */
export type Level = 'country' | 'region' | 'province' | 'municipality' | 'barangay'

export const LEVEL_FROM_ZOOM: Record<Level, number> = {
  country: 0,
  region: 1,
  province: 3,
  municipality: 5,
  barangay: 8,
}

/** The level the map describes at this zoom. */
export function levelAt(zoom: number): Level {
  if (zoom >= LEVEL_FROM_ZOOM.barangay) return 'barangay'
  if (zoom >= LEVEL_FROM_ZOOM.municipality) return 'municipality'
  if (zoom >= LEVEL_FROM_ZOOM.province) return 'province'
  if (zoom >= LEVEL_FROM_ZOOM.region) return 'region'
  return 'country'
}
