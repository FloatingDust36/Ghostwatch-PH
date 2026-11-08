import { useEffect, useState } from 'react'
import type { PublicData } from '../data'
import { BarangayIndex, type PlaceLookup } from './places'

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
