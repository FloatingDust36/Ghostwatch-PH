import { beforeAll, describe, expect, it } from 'vitest'
import type { Places } from '../data'
import { hasRealData, realData } from '../test/realData'
import {
  normalize,
  searchMunicipalities,
  SUGGESTED_MUNICIPALITIES,
  suggestedMunicipalities,
} from './municipalities'

let places: Places
beforeAll(async () => {
  if (hasRealData) places = (await realData()).places
})

describe('normalize', () => {
  it('ignores capitals, accents, and punctuation', () => {
    expect(normalize('  Las Piñas ')).toBe('las pinas')
    expect(normalize('Santo Niño (Pob.)')).toBe('santo nino pob')
  })
})

describe.skipIf(!hasRealData)('searchMunicipalities, on the real places', () => {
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
    const names = searchMunicipalities(places, 'mal', 20).map((t) => t.name)
    const first = names.findIndex((n) => !n.toLowerCase().startsWith('mal'))
    expect(
      first === -1 || names.slice(first).every((n) => !n.toLowerCase().startsWith('mal')),
    ).toBe(true)
    expect(names[0].toLowerCase().startsWith('mal')).toBe(true)
  })

  it('finds every city and municipality in a province (Bulacan’s 24)', () => {
    const found = searchMunicipalities(places, 'bulacan', 50).map((t) => t.name)
    expect(found).toHaveLength(24)
    expect(found[0]).toBe('Bulacan') // the municipality named Bulacan comes first
    expect(found).toContain('Malolos City')
    expect(found).toContain('San Jose Del Monte City')
  })

  it('returns nothing for an empty query', () => {
    expect(searchMunicipalities(places, '  ')).toEqual([])
  })
})

describe.skipIf(!hasRealData)('suggestedMunicipalities', () => {
  it('offers every well-known city, under its official name', () => {
    expect(suggestedMunicipalities(places)).toHaveLength(SUGGESTED_MUNICIPALITIES.length)
    expect(suggestedMunicipalities(places).map((t) => t.name)).toEqual([
      'Quezon City',
      'Manila City',
      'Cebu City',
      'Davao City',
      'Iloilo City',
      'Baguio City',
    ])
  })
})
