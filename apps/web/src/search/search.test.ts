import { beforeAll, describe, expect, it } from 'vitest'
import type { Barangay, PublicData } from '../data'
import { normalize } from '../map/municipalities'
import { hasRealData, realData } from '../test/realData'
import {
  looksLikeId,
  matchIds,
  searchBarangays,
  searchDescriptions,
  searchProvinces,
  searchRegions,
} from './search'

let data: PublicData
let barangays: readonly Barangay[]
let ids: readonly string[]
let lines: string[]
beforeAll(async () => {
  if (!hasRealData) return
  data = await realData()
  barangays = await data.barangays()
  ids = await data.ids()
  lines = (await data.descriptions()).map(normalize)
})

describe.skipIf(!hasRealData)('searchRegions and searchProvinces, on the real places', () => {
  it('finds a region by its label, its DPWH name, or another name people use', () => {
    expect(searchRegions(data.places, 'central').map((r) => r.name)).toEqual([
      'Central Luzon (Region III)',
      'Central Visayas (Region VII)',
    ])
    expect(searchRegions(data.places, 'region iii')[0].name).toBe('Central Luzon (Region III)')
    expect(searchRegions(data.places, 'metro manila')[0]).toEqual({
      index: 0,
      name: 'National Capital Region (NCR)',
      where: 'Philippines',
    })
  })

  it('finds real provinces only, with their region', () => {
    expect(searchProvinces(data.places, 'bula')).toEqual([
      {
        index: data.places.provinces.findIndex((p) => p.name === 'Bulacan'),
        name: 'Bulacan',
        where: 'Central Luzon (Region III)',
      },
    ])
    expect(searchProvinces(data.places, 'metro')).toEqual([]) // Metro Manila's four districts
    // "City of Isabela (not a province)" is a stand-in in the places; the province Isabela is real
    expect(searchProvinces(data.places, 'isabela').map((p) => p.name)).toEqual(['Isabela'])
  })
})

describe.skipIf(!hasRealData)('searchBarangays, on the 42,001 real barangays', () => {
  it('finds barangays by name, accents optional, starts-with first', () => {
    const found = searchBarangays(data.places, barangays, 'santo nino', 50)
    expect(found.length).toBeGreaterThan(0)
    for (const b of found) expect(normalize(b.name)).toMatch(/^brgy santo nino/)
    const malolos = searchBarangays(data.places, barangays, 'santo nino', 1000).find(
      (b) => b.where === 'Malolos City, Bulacan',
    )
    expect(malolos?.name).toBe('Brgy. Santo Niño')
  })

  it('waits for three letters', () => {
    expect(searchBarangays(data.places, barangays, 'sa')).toEqual([])
  })
})

describe.skipIf(!hasRealData)('contract IDs, on the real IDs', () => {
  it('recognizes what could be an ID', () => {
    expect(looksLikeId('22FC0015')).toBe(true)
    expect(looksLikeId('24MC0100')).toBe(true)
    expect(looksLikeId('seawall')).toBe(false)
    expect(looksLikeId('12')).toBe(false)
  })

  it('puts the exact ID first, then IDs starting with it', () => {
    expect(matchIds(ids, '22fc0015').map((i) => ids[i])).toEqual(['22FC0015'])
    const prefixed = matchIds(ids, '22FC001').map((i) => ids[i])
    expect(prefixed).toHaveLength(3)
    for (const id of prefixed) expect(id.startsWith('22FC001')).toBe(true)
  })
})

describe.skipIf(!hasRealData)('searchDescriptions, on the real descriptions', () => {
  it('needs every word, in any order', () => {
    const found = searchDescriptions(lines, 'hagonoy seawall', 50)
    expect(found.length).toBeGreaterThan(0)
    for (const i of found) expect(lines[i]).toMatch(/(?=.*hagonoy)(?=.*seawall)/)
    expect(searchDescriptions(lines, 'barracks busig')).toContain(ids.indexOf('22FC0015'))
  })

  it('ranks words matched at their start above words found inside others', () => {
    const found = searchDescriptions(lines, 'sea hagonoy', 200)
    const atStart = (i: number) => ` ${lines[i]}`.includes(' sea')
    const firstInside = found.findIndex((i) => !atStart(i))
    if (firstInside >= 0) expect(found.slice(firstInside).every((i) => !atStart(i))).toBe(true)
    expect(atStart(found[0])).toBe(true)
  })

  it('ignores one-letter words and empty queries', () => {
    expect(searchDescriptions(lines, ' ')).toEqual([])
    expect(searchDescriptions(lines, 'a')).toEqual([])
  })
})
