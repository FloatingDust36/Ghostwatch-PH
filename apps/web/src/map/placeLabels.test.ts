import { beforeAll, describe, expect, it } from 'vitest'
import { hasRealData, realLookup } from '../test/realData'
import { declutter, placeLabels, type PlaceLabel } from './placeLabels'
import type { PlaceLookup } from './places'

let lookup: PlaceLookup
beforeAll(async () => {
  if (hasRealData) lookup = await realLookup()
})

const MANILA: [number, number] = [120.98, 14.6]

describe.skipIf(!hasRealData)('the names of the level the map is on, from the real places', () => {
  it('names regions at the country and region levels, without the region number', () => {
    const labels = placeLabels(lookup.places, null, 'country', MANILA)
    expect(labels).toHaveLength(lookup.places.regions.length)
    expect(labels.map((l) => l.name)).toContain('Central Luzon')
    expect(labels.every((l) => !/\(/.test(l.name))).toBe(true)
  })

  it('names Metro Manila once among the provinces, and gives bigger places priority', () => {
    const labels = placeLabels(lookup.places, null, 'province', MANILA)
    expect(labels.filter((l) => l.name === 'Metro Manila')).toHaveLength(1)
    const by = (name: string) => labels.find((l) => l.name === name)!
    expect(by('Palawan').priority).toBeGreaterThan(by('Siquijor').priority)
  })

  it('names cities as people say them, and leaves out the place the pin already names', () => {
    const all = placeLabels(lookup.places, null, 'municipality', MANILA)
    const manila = lookup.places.municipalities.findIndex((m) => m.name === 'City of Manila')
    expect(all.find((l) => l.id === `municipality-${manila}`)?.name).toBe('Manila City')
    const without = placeLabels(lookup.places, null, 'municipality', MANILA, {
      kind: 'municipality',
      index: manila,
    })
    expect(without).toHaveLength(all.length - 1)
  })

  it('names only the barangays around the center, by their own names', () => {
    const labels = placeLabels(lookup.places, lookup.barangays, 'barangay', MANILA)
    expect(labels.length).toBeGreaterThan(100)
    expect(labels.length).toBeLessThan(lookup.barangays.length / 10)
    expect(labels.every((l) => !l.name.startsWith('Brgy. '))).toBe(true)
    expect(placeLabels(lookup.places, null, 'barangay', MANILA)).toEqual([])
  })
})

describe('declutter', () => {
  const label = (name: string, x: number, priority: number): PlaceLabel => ({
    id: name,
    name,
    position: [x, 0],
    priority,
  })
  // A flat test projection: longitude is the pixel x, every name on the line y = 100.
  const project = ([x]: [number, number]) => ({ x, y: 100, scale: 1 })

  it('keeps the bigger place where two names would touch, and the rest where they fit', () => {
    const kept = declutter(
      [label('Small', 210, 1), label('Big Place', 200, 50), label('Far', 600, 1)],
      project,
      14,
      [800, 400],
    )
    expect(kept.map((l) => l.name)).toEqual(['Big Place', 'Far'])
    expect(kept[0]!.scale).toBe(1)
  })

  it('leaves out names off screen, at its edges, or behind the camera', () => {
    const kept = declutter(
      [label('Edge', 5, 1), label('Beyond', 900, 1), label('Middle', 400, 1)],
      ([x]) => (x === 400 ? { x, y: 100, scale: 1 } : x === 900 ? null : { x, y: 100, scale: 1 }),
      14,
      [800, 400],
    )
    expect(kept.map((l) => l.name)).toEqual(['Middle'])
  })

  it('keeps names clear of what floats over the map', () => {
    const kept = declutter(
      [label('Under the bar', 400, 1)],
      project,
      14,
      [800, 400],
      [120, 0, 0, 0],
    )
    expect(kept).toEqual([])
  })

  it('leaves out names that a tilted horizon would shrink too small to read', () => {
    const kept = declutter(
      [label('Near', 200, 1), label('Horizon', 500, 1)],
      ([x]) => ({ x, y: 100, scale: x === 500 ? 0.4 : 1 }),
      14,
      [800, 400],
    )
    expect(kept.map((l) => l.name)).toEqual(['Near'])
  })
})
