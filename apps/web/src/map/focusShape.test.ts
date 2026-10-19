import { describe, expect, it } from 'vitest'
import { focusFeatures } from './focusShape'

const square = (x: number, y: number): [number, number][] => [
  [x, y],
  [x + 1, y],
  [x + 1, y + 1],
  [x, y + 1],
  [x, y],
]
const area = (ring: [number, number][]) =>
  ring.slice(0, -1).reduce((s, [x, y], k) => s + x * ring[k + 1][1] - ring[k + 1][0] * y, 0)

describe('focusFeatures', () => {
  // A municipality of two islands, one with a hole (an enclave of another municipality).
  const outline = {
    bbox: [120, 14, 123, 15] as [number, number, number, number],
    polygons: [[square(120, 14), square(120.25, 14.25)], [square(122, 14)]],
  }
  const [veil, border] = focusFeatures(outline).features

  it('cuts every part of the place out of the veil, winding opposite to it', () => {
    const rings = (veil.geometry as GeoJSON.Polygon).coordinates as [number, number][][]
    expect(rings).toHaveLength(3) // the world, and one hole per island
    const [world, ...holes] = rings
    for (const hole of holes) expect(Math.sign(area(hole))).toBe(-Math.sign(area(world)))
  })

  it('draws every ring of the place as its border, holes included', () => {
    expect((border.geometry as GeoJSON.MultiLineString).coordinates).toHaveLength(3)
  })
})
