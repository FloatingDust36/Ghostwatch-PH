import { beforeAll, describe, expect, it } from 'vitest'
import type { Outline } from '../data'
import { hasRealData, realData, realLookup, realProject } from '../test/realData'
import {
  describePlace,
  insideOutline,
  isIndependentCity,
  municipalityName,
  nearestBarangay,
  provinceName,
  type PlaceLookup,
} from './places'

let lookup: PlaceLookup
let outlines: readonly Outline[]
beforeAll(async () => {
  if (!hasRealData) return
  lookup = await realLookup()
  outlines = (await (await realData()).barangayOutlines())!
})

/** A real barangay by name and its city's or municipality's PSA name, with its index. */
const barangay = (name: string, municipality: string) => {
  const index = lookup.barangays.findIndex(
    (b) => b.name === name && lookup.places.municipalities[b.municipality].name === municipality,
  )
  return { index, center: lookup.barangays[index].center }
}
const municipality = (name: string) =>
  lookup.places.municipalities.findIndex((m) => m.name === name)

describe.skipIf(!hasRealData)('BarangayIndex, on the real borders', () => {
  it('finds the barangay that contains a point', () => {
    for (const [name, within] of [
      ['Cofradia', 'City of Malolos'],
      ['Atlag', 'City of Malolos'],
      ['Ihubok II', 'Basco'],
    ]) {
      const b = barangay(name, within)
      expect(lookup.index!.find(...b.center)).toBe(b.index)
    }
  })

  it('finds nothing at sea (22FC0015’s coordinates, 280 km out)', async () => {
    const { project } = await realProject('22FC0015')
    const [site] = project.sites
    expect(lookup.index!.find(site.longitude!, site.latitude!)).toBeUndefined()
  })

  it('agrees with a direct check of every border', () => {
    const [x, y] = barangay('Atlag', 'City of Malolos').center
    for (let k = 0; k < 200; k++) {
      const lng = x - 0.03 + (k % 20) * 0.003
      const lat = y - 0.02 + Math.floor(k / 20) * 0.004
      const direct = outlines.findIndex(
        ({ bbox: [w, s, e, n], ...o }) =>
          w <= lng &&
          lng <= e &&
          s <= lat &&
          lat <= n &&
          insideOutline(lng, lat, { bbox: [w, s, e, n], ...o }),
      )
      expect(lookup.index!.find(lng, lat) ?? -1).toBe(direct)
    }
  })
})

describe.skipIf(!hasRealData)('names, as PSA writes them', () => {
  it('reads city and municipality names the way people say them', () => {
    expect(municipalityName('City of Malolos')).toBe('Malolos City')
    expect(municipalityName('Quezon City')).toBe('Quezon City')
    expect(municipalityName('Hagonoy')).toBe('Hagonoy')
    for (const name of ['City of Malolos', 'Quezon City', 'Hagonoy']) {
      expect(municipality(name)).toBeGreaterThanOrEqual(0)
    }
  })

  it('tells a city in no province from one inside a province', () => {
    expect(isIndependentCity(lookup.places, municipality('City of Malolos'))).toBe(false)
    const bacolod = municipality('City of Bacolod') // listed under Negros Occidental, coded on its own
    expect(lookup.places.provinces[lookup.places.municipalities[bacolod].province].name).toBe(
      'Negros Occidental',
    )
    expect(isIndependentCity(lookup.places, bacolod)).toBe(true)
  })

  it('calls the NCR districts Metro Manila', () => {
    const manila = lookup.places.municipalities[municipality('City of Manila')]
    expect(lookup.places.provinces[manila.province].name).toBe('Metropolitan Manila First District')
    expect(provinceName(lookup.places.provinces[manila.province].name)).toBe('Metro Manila')
    expect(provinceName('Bulacan')).toBe('Bulacan')
  })

  it('finds the nearest barangay center', () => {
    const atlag = barangay('Atlag', 'City of Malolos')
    const [x, y] = atlag.center
    expect(nearestBarangay(lookup.barangays, x + 0.0001, y)).toBe(atlag.index)
  })
})

describe.skipIf(!hasRealData)('describePlace, on real places', () => {
  it('names the barangay up close', () => {
    const [x, y] = barangay('Cofradia', 'City of Malolos').center
    expect(describePlace(lookup, x, y, 8)).toEqual({
      primary: 'Brgy. Cofradia',
      secondary: 'Malolos City, Bulacan',
      onLand: true,
    })
  })

  it('climbs the levels as you zoom out: city, province, region, country', () => {
    const [x, y] = barangay('Cofradia', 'City of Malolos').center
    expect(describePlace(lookup, x, y, 6).primary).toBe('Malolos City')
    expect(describePlace(lookup, x, y, 4).primary).toBe('Bulacan')
    expect(describePlace(lookup, x, y, 2).primary).toBe('Central Luzon (Region III)')
    expect(describePlace(lookup, x, y, 0).primary).toBe('Philippines')
  })

  it('names a city that is in no province at the province level (Bacolod)', () => {
    const b = lookup.barangays.findIndex((x) => x.municipality === municipality('City of Bacolod'))
    const [x, y] = lookup.barangays[b].center
    expect(describePlace(lookup, x, y, 4).primary).toBe('Bacolod City')
  })

  it('says when the spot is in the sea, naming the nearest coast (22FC0015)', async () => {
    const { project } = await realProject('22FC0015')
    const [site] = project.sites
    const place = describePlace(lookup, site.longitude!, site.latitude!, 7)
    expect(place.primary).toBe('Off the coast')
    expect(place.onLand).toBe(false)
    expect(describePlace(lookup, site.longitude!, site.latitude!, 1).primary).toBe(
      'Philippine waters',
    )
  })

  it('falls back to the nearest barangay while borders are not loaded', () => {
    const [x, y] = barangay('Atlag', 'City of Malolos').center
    expect(describePlace({ ...lookup, index: null }, x, y, 8).primary).toBe('Brgy. Atlag')
  })
})
