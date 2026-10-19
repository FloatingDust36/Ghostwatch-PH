import { describe, expect, it } from 'vitest'
import type { Places } from '../data'
import { normalize, searchMunicipalities, suggestedMunicipalities } from './municipalities'

const at = {
  center: [0, 0] as [number, number],
  bbox: [0, 0, 1, 1] as [number, number, number, number],
}
const places: Places = {
  regions: [{ name: 'Region III', label: 'Central Luzon (Region III)', ...at }],
  provinces: [
    { name: 'Bulacan', region: 0, psgc: '', ...at },
    { name: 'Metropolitan Manila Fourth District', region: 0, psgc: '', ...at },
  ],
  municipalities: [
    { name: 'City of Malolos (Capital)', province: 0, psgc: '', ...at },
    { name: 'Hagonoy', province: 0, psgc: '', ...at },
    { name: 'City of Las Piñas', province: 1, psgc: '', ...at },
    { name: 'Malabon City', province: 1, psgc: '', ...at },
    { name: 'Quezon City', province: 1, psgc: '', ...at },
  ],
}

describe('normalize', () => {
  it('ignores capitals, accents, and punctuation', () => {
    expect(normalize('  Las Piñas ')).toBe('las pinas')
    expect(normalize('Santo Niño (Pob.)')).toBe('santo nino pob')
  })
})

describe('searchMunicipalities', () => {
  it('finds a city by the name people use', () => {
    expect(searchMunicipalities(places, 'malolos').map((t) => t.name)).toEqual(['Malolos City'])
  })

  it('finds names typed without the ñ', () => {
    expect(searchMunicipalities(places, 'las pinas')[0]).toMatchObject({
      name: 'Las Piñas City',
      province: 'Metro Manila',
    })
  })

  it('puts names that start with the query first', () => {
    expect(searchMunicipalities(places, 'mal').map((t) => t.name)).toEqual([
      'Malabon City',
      'Malolos City',
    ])
  })

  it('finds every city and municipality in a province', () => {
    expect(searchMunicipalities(places, 'bulacan').map((t) => t.name)).toEqual([
      'Hagonoy',
      'Malolos City',
    ])
  })

  it('returns nothing for an empty query', () => {
    expect(searchMunicipalities(places, '  ')).toEqual([])
  })
})

describe('suggestedMunicipalities', () => {
  it('offers the well-known cities this snapshot has', () => {
    expect(suggestedMunicipalities(places).map((t) => t.name)).toEqual(['Quezon City'])
  })
})
