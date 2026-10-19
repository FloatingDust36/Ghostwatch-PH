import type { Outline } from '../data'

type Ring = [number, number][]

/** Twice the signed area of a ring (its sign says which way it winds). */
function signedArea(ring: Ring): number {
  let sum = 0
  for (let k = 0; k < ring.length - 1; k++) {
    sum += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1]
  }
  return sum
}

const windingOf = (ring: Ring, positive: boolean): Ring =>
  signedArea(ring) > 0 === positive ? ring : [...ring].reverse()

/** Far beyond the Philippines on every side, so the veil covers whatever is in view. */
const WORLD: Ring = [
  [90, -20],
  [160, -20],
  [160, 40],
  [90, 40],
  [90, -20],
]

/**
 * The place in focus as GeoJSON: its border (every part's outer ring and holes, as
 * lines) and a veil with the place cut out of it. The veil's holes wind opposite to its outer
 * ring, which is how the map tells a hole from another polygon.
 */
export function focusFeatures(outline: Outline): GeoJSON.FeatureCollection {
  const rings = outline.polygons.flatMap((polygon) => polygon) as Ring[]
  const outers = outline.polygons.map((polygon) => polygon[0] as Ring)
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { part: 'veil' },
        geometry: {
          type: 'Polygon',
          coordinates: [windingOf(WORLD, true), ...outers.map((ring) => windingOf(ring, false))],
        },
      },
      {
        type: 'Feature',
        properties: { part: 'border' },
        geometry: { type: 'MultiLineString', coordinates: rings },
      },
    ],
  }
}
