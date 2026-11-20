import { useEffect, useState } from 'react'
import type { PublicData } from '../data'
import { BarangayIndex, type PlaceLookup } from './places'

/** How long the exact barangay borders wait after the map opens (ms). */
const OUTLINES_AFTER_MS = 2500

/**
 * Place names for a pin. Starts approximate (nearest barangay center) as soon as the barangay
 * list arrives, then exact once the borders have loaded in the background.
 */
export function usePlaceLookup(data: PublicData): PlaceLookup | null {
  const [lookup, setLookup] = useState<PlaceLookup | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const barangays = await data.barangays()
      if (cancelled) return
      setLookup({ places: data.places, barangays, index: null })
      // The exact borders (about 5 MB) wait until the map's first view has its basemap.
      await new Promise((resolve) => setTimeout(resolve, OUTLINES_AFTER_MS))
      if (cancelled) return
      const outlines = await data.barangayOutlines()
      if (cancelled || !outlines) return
      setLookup({ places: data.places, barangays, index: new BarangayIndex(outlines) })
    })().catch(() => {
      // Names are a convenience: without them the pin still marks the spot.
    })
    return () => {
      cancelled = true
    }
  }, [data])
  return lookup
}
