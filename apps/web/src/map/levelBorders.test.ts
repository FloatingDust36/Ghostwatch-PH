import { describe, expect, it } from 'vitest'
import type { Lines, MunicipalityOutline } from '../data'
import { hasRealData, realData } from '../test/realData'
import { barangayLines, bordersInView, municipalitiesNear } from './levelBorders'

const line = (lng: number, lat: number): Lines[number] => [
  [lng, lat],
  [lng + 0.001, lat],
]

describe('bordersInView', () => {
  const borders = {
    region: [line(121, 14), line(125, 8)],
    barangay: [line(120.81, 14.84), line(120.82, 14.85), line(124, 10)],
  }

  it('draws a small level whole', () => {
    expect(bordersInView(borders, 'region', [121, 14])).toEqual([
      { id: 'borders-region', lines: borders.region },
    ])
  })

  it('draws only the squares of a big level near the center', () => {
    const chunks = bordersInView(borders, 'barangay', [120.81, 14.84])
    const drawn = chunks.flatMap((chunk) => chunk.lines)
    expect(drawn).toContain(borders.barangay[0])
    expect(drawn).toContain(borders.barangay[1])
    expect(drawn).not.toContain(borders.barangay[2]) // far away, in Cebu
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length) // stable, unique ids
  })

  it('draws nothing at the country level, or for a level not loaded yet', () => {
    expect(bordersInView(borders, 'country', [121, 14])).toEqual([])
    expect(bordersInView(borders, 'province', [121, 14])).toEqual([])
  })
})

describe.skipIf(!hasRealData)('the exact barangay lines, from the real places', () => {
  it('finds the cities around a spot, and reads every barangay border of one as lines', async () => {
    const data = await realData()
    const duljo: [number, number] = [123.8836, 10.2931] // Cebu City
    const near = municipalitiesNear(data.places, duljo)
    const names = near.map((i) => data.places.municipalities[i]!.name)
    expect(names).toContain('City of Cebu')
    expect(near.length).toBeLessThan(20)
    const cebu = near.find((i) => data.places.municipalities[i]!.name === 'City of Cebu')!
    const lines = barangayLines((await data.outline('municipality', cebu)) as MunicipalityOutline)
    expect(lines.length).toBeGreaterThanOrEqual(80) // Cebu City has 80 barangays
    // The same rings the focus outline draws: a barangay's own outline is among them.
    const barangays = await data.barangays()
    const index = barangays.findIndex((b) => b.name === 'Duljo' && b.municipality === cebu)
    const outline = (await data.outline('barangay', index))!
    expect(lines).toContainEqual(outline.polygons[0]![0])
  })
})
