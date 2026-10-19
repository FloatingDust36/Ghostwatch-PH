import { describe, expect, it } from 'vitest'
import type { Barangay, Places } from '../data'
import { normalize } from '../map/municipalities'
import {
  looksLikeId,
  matchIds,
  searchBarangays,
  searchDescriptions,
  searchProvinces,
  searchRegions,
} from './search'

const at = {
  center: [0, 0] as [number, number],
  bbox: [0, 0, 1, 1] as [number, number, number, number],
}
const places: Places = {
  regions: [{ name: 'Region III', label: 'Central Luzon (Region III)', ...at }],
  provinces: [{ name: 'Bulacan', region: 0, psgc: '', ...at }],
  municipalities: [{ name: 'City of Malolos (Capital)', province: 0, psgc: '', ...at }],
}
const barangay = (name: string): Barangay => ({ name, municipality: 0, psgc: '', center: [0, 0] })

describe('searchRegions and searchProvinces', () => {
  const country: Places = {
    regions: [
      { name: 'National Capital Region', label: 'National Capital Region (NCR)', ...at },
      { name: 'Region III', label: 'Central Luzon (Region III)', ...at },
    ],
    provinces: [
      { name: 'Metropolitan Manila First District', region: 0, psgc: '1307400000', ...at },
      { name: 'Bulacan', region: 1, psgc: '0301400000', ...at },
      { name: 'City of Isabela (not a province)', region: 1, psgc: '', ...at },
    ],
    municipalities: [],
  }
  it('finds a region by its label, its DPWH name, or another name people use', () => {
    expect(searchRegions(country, 'central').map((r) => r.index)).toEqual([1])
    expect(searchRegions(country, 'region iii').map((r) => r.index)).toEqual([1])
    expect(searchRegions(country, 'metro manila')[0]).toEqual({
      index: 0,
      name: 'National Capital Region (NCR)',
      where: 'Philippines',
    })
  })
  it('finds real provinces only, with their region', () => {
    expect(searchProvinces(country, 'bula')).toEqual([
      { index: 1, name: 'Bulacan', where: 'Central Luzon (Region III)' },
    ])
    expect(searchProvinces(country, 'metro')).toEqual([]) // Metro Manila's districts
    expect(searchProvinces(country, 'isabela')).toEqual([]) // a stand-in, not a province
  })
})

describe('searchBarangays', () => {
  const barangays = [
    'Santo Niño (Pob.)',
    'Santisima Trinidad',
    'Bagong Santo Rosario',
    'Atlag',
  ].map(barangay)

  it('finds barangays by name, accents optional, starts-with first', () => {
    expect(searchBarangays(places, barangays, 'santo').map((b) => b.name)).toEqual([
      'Brgy. Santo Niño (Pob.)',
      'Brgy. Bagong Santo Rosario',
    ])
    expect(searchBarangays(places, barangays, 'santo nino')[0]).toEqual({
      index: 0,
      name: 'Brgy. Santo Niño (Pob.)',
      where: 'Malolos City, Bulacan',
    })
  })

  it('waits for three letters', () => {
    expect(searchBarangays(places, barangays, 'sa')).toEqual([])
  })
})

describe('contract IDs', () => {
  const ids = ['MOCK-000122', 'MOCK-000123', 'MOCK-001230', 'MOCK-012300']

  it('recognizes what could be an ID', () => {
    expect(looksLikeId('MOCK-000123')).toBe(true)
    expect(looksLikeId('24NA0004')).toBe(true)
    expect(looksLikeId('seawall')).toBe(false)
    expect(looksLikeId('12')).toBe(false)
  })

  it('puts the exact ID first, then IDs starting with it', () => {
    expect(matchIds(ids, 'mock-00012')).toEqual([0, 1])
    expect(matchIds(ids, 'MOCK-000123')).toEqual([1])
  })
})

describe('searchDescriptions', () => {
  const lines = [
    'CONSTRUCTION OF SEAWALL, BRGY. LELING, HAGONOY, DAVAO DEL SUR',
    'REPAIR OF OVERSEAS WORKERS CENTER, HAGONOY, BULACAN',
    'CONSTRUCTION OF SEAWALL, HAGONOY, BULACAN',
    'CONSTRUCTION OF ROAD, MALOLOS CITY, BULACAN',
  ].map(normalize)

  it('needs every word, in any order', () => {
    expect(searchDescriptions(lines, 'hagonoy seawall')).toEqual([0, 2])
    expect(searchDescriptions(lines, 'seawall malolos')).toEqual([])
  })

  it('ranks words matched at their start above words found inside others', () => {
    expect(searchDescriptions(lines, 'sea hagonoy')).toEqual([0, 2, 1])
  })

  it('ignores one-letter words and empty queries', () => {
    expect(searchDescriptions(lines, ' ')).toEqual([])
    expect(searchDescriptions(lines, 'a')).toEqual([])
  })
})
