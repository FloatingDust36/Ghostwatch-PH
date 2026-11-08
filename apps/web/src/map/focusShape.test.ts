import { beforeAll, describe, expect, it } from 'vitest'
import type { Outline } from '../data'
import { hasRealData, realData } from '../test/realData'
import { focusFeatures } from './focusShape'

const area = (ring: [number, number][]) =>
  ring.slice(0, -1).reduce((s, [x, y], k) => s + x * ring[k + 1][1] - ring[k + 1][0] * y, 0)

// Real barangay borders: one in several parts (islands), one with a hole (an enclave).
let parts: Outline
let holed: Outline
beforeAll(async () => {
  if (!hasRealData) return
  const outlines = (await (await realData()).barangayOutlines())!
  parts = outlines.find((o) => o.polygons.length > 1)!
  holed = outlines.find((o) => o.polygons.some((polygon) => polygon.length > 1))!
})

describe.skipIf(!hasRealData)('focusFeatures, on a real border', () => {
  it('cuts every part of the place out of the veil, winding opposite to it', () => {
    const [veil] = focusFeatures(parts).features
    const rings = (veil.geometry as GeoJSON.Polygon).coordinates as [number, number][][]
    expect(rings).toHaveLength(1 + parts.polygons.length) // the world, and one hole per part
    const [world, ...holes] = rings
    for (const hole of holes) expect(Math.sign(area(hole))).toBe(-Math.sign(area(world)))
  })

  it('draws every ring of the place as its border, holes included', () => {
    const [, border] = focusFeatures(holed).features
    const rings = holed.polygons.reduce((n, polygon) => n + polygon.length, 0)
    expect(rings).toBeGreaterThan(holed.polygons.length)
    expect((border.geometry as GeoJSON.MultiLineString).coordinates).toHaveLength(rings)
  })
})
