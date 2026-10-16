import { describe, expect, it } from 'vitest'
import type { Places } from '../data'
import { normalize, searchTowns, suggestedTowns } from './towns'

const at = {
  center: [0, 0] as [number, number],
  bbox: [0, 0, 1, 1] as [number, number, number, number],
}
const places: Places = {
  regions: [{ name: 'Region III', ...at }],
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

describe('searchTowns', () => {
  it('finds a town by the name people use', () => {
    expect(searchTowns(places, 'malolos').map((t) => t.name)).toEqual(['Malolos City'])
  })

  it('finds names typed without the ñ', () => {
    expect(searchTowns(places, 'las pinas')[0]).toMatchObject({
      name: 'Las Piñas City',
      province: 'Metro Manila',
    })
  })

  it('puts names that start with the query first', () => {
    expect(searchTowns(places, 'mal').map((t) => t.name)).toEqual(['Malabon City', 'Malolos City'])
  })

  it('finds every town in a province', () => {
    expect(searchTowns(places, 'bulacan').map((t) => t.name)).toEqual(['Hagonoy', 'Malolos City'])
  })

  it('returns nothing for an empty query', () => {
    expect(searchTowns(places, '  ')).toEqual([])
  })
})

describe('suggestedTowns', () => {
  it('offers the well-known cities this snapshot has', () => {
    expect(suggestedTowns(places).map((t) => t.name)).toEqual(['Quezon City'])
  })
})
