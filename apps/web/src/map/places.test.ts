import { describe, expect, it } from 'vitest'
import type { Barangay, Outline, Places } from '../data'
import {
  BarangayIndex,
  describePlace,
  insideOutline,
  nearestBarangay,
  isIndependentCity,
  municipalityName,
  provinceName,
} from './places'

const square = (west: number, south: number, size: number): [number, number][] => [
  [west, south],
  [west + size, south],
  [west + size, south + size],
  [west, south + size],
  [west, south],
]

// Two barangays side by side in Malolos; the second has a hole (a lake that's not part of it).
const outlines: Outline[] = [
  { bbox: [120.8, 14.8, 120.81, 14.81], polygons: [[square(120.8, 14.8, 0.01)]] },
  {
    bbox: [120.81, 14.8, 120.82, 14.81],
    polygons: [[square(120.81, 14.8, 0.01), square(120.814, 14.804, 0.002)]],
  },
]
const barangays: Barangay[] = [
  { name: 'Cofradia', municipality: 0, psgc: '0301410001', center: [120.805, 14.805] },
  { name: 'Atlag', municipality: 0, psgc: '0301410002', center: [120.815, 14.805] },
]
const places: Places = {
  regions: [
    {
      name: 'Region III',
      label: 'Central Luzon (Region III)',
      center: [120.8, 14.8],
      bbox: [120, 14, 121, 15],
    },
  ],
  provinces: [
    {
      name: 'Bulacan',
      region: 0,
      psgc: '0301400000',
      center: [120.8, 14.8],
      bbox: [120, 14, 121, 15],
    },
  ],
  municipalities: [
    {
      name: 'City of Malolos (Capital)',
      province: 0,
      psgc: '0301410000',
      center: [120.8, 14.8],
      bbox: [120, 14, 121, 15],
    },
  ],
}
const lookup = { places, barangays, index: new BarangayIndex(outlines) }

describe('BarangayIndex', () => {
  it('finds the barangay that contains a point', () => {
    expect(lookup.index.find(120.803, 14.806)).toBe(0)
    expect(lookup.index.find(120.818, 14.801)).toBe(1)
  })

  it('finds nothing in a hole or outside every border', () => {
    expect(lookup.index.find(120.815, 14.805)).toBeUndefined() // the lake
    expect(lookup.index.find(121.5, 14.5)).toBeUndefined()
  })

  it('agrees with a direct check of every border', () => {
    for (let k = 0; k < 200; k++) {
      const lng = 120.795 + (k % 20) * 0.0015
      const lat = 14.795 + Math.floor(k / 20) * 0.002
      const direct = outlines.findIndex((o) => insideOutline(lng, lat, o))
      expect(lookup.index.find(lng, lat) ?? -1).toBe(direct)
    }
  })
})

describe('names', () => {
  it('reads city and municipality names the way people say them', () => {
    expect(municipalityName('City of Malolos (Capital)')).toBe('Malolos City')
    expect(municipalityName('Quezon City')).toBe('Quezon City')
    expect(municipalityName('Hagonoy')).toBe('Hagonoy')
  })

  it('tells a city in no province from one inside a province', () => {
    expect(isIndependentCity(places, 0)).toBe(false) // Malolos is in Bulacan
    const bacolod = {
      ...places,
      municipalities: [{ ...places.municipalities[0], psgc: '1830200000' }],
    }
    expect(isIndependentCity(bacolod, 0)).toBe(true) // coded on its own, not under the province
  })

  it('calls the NCR districts Metro Manila', () => {
    expect(provinceName('Metropolitan Manila First District')).toBe('Metro Manila')
    expect(provinceName('Bulacan')).toBe('Bulacan')
  })

  it('finds the nearest barangay center', () => {
    expect(nearestBarangay(barangays, 120.816, 14.81)).toBe(1)
  })
})

describe('describePlace', () => {
  it('names the barangay up close', () => {
    expect(describePlace(lookup, 120.803, 14.806, 8)).toEqual({
      primary: 'Brgy. Cofradia',
      secondary: 'Malolos City, Bulacan',
      onLand: true,
    })
  })

  it('climbs the levels as you zoom out: city, province, region, country', () => {
    expect(describePlace(lookup, 120.803, 14.806, 6).primary).toBe('Malolos City')
    expect(describePlace(lookup, 120.803, 14.806, 4).primary).toBe('Bulacan')
    expect(describePlace(lookup, 120.803, 14.806, 2).primary).toBe('Central Luzon (Region III)')
    expect(describePlace(lookup, 120.803, 14.806, 0).primary).toBe('Philippines')
  })

  it('names a city that is in no province at the province level', () => {
    const bacolod = {
      ...lookup,
      places: {
        ...places,
        municipalities: [
          { ...places.municipalities[0], name: 'City of Bacolod', psgc: '1830200000' },
        ],
      },
    }
    expect(describePlace(bacolod, 120.803, 14.806, 4).primary).toBe('Bacolod City')
  })

  it('says when the spot is in the sea, naming the nearest coast', () => {
    expect(describePlace(lookup, 120.83, 14.79, 7)).toEqual({
      primary: 'Off the coast',
      secondary: 'of Malolos City, Bulacan',
      onLand: false,
    })
  })

  it('treats a gap between simplified borders as land, naming the nearest barangay', () => {
    // A strip of land covering both barangays and the gap just above them.
    const country: Outline = {
      bbox: [120.79, 14.79, 120.83, 14.82],
      polygons: [[square(120.79, 14.79, 0.03)]],
    }
    const withLand = { ...lookup, places: { ...places, country } }
    expect(describePlace(withLand, 120.816, 14.8115, 8)).toEqual({
      primary: 'Brgy. Atlag',
      secondary: 'Malolos City, Bulacan',
      onLand: true,
    })
    expect(describePlace(withLand, 120.85, 14.85, 8).onLand).toBe(false) // beyond the land
  })

  it('falls back to the nearest barangay while borders are not loaded', () => {
    const approximate = { ...lookup, index: null }
    expect(describePlace(approximate, 120.8155, 14.8055, 8).primary).toBe('Brgy. Atlag')
  })
})
