import { describe, expect, it } from 'vitest'
import { hexRadiusMeters, searchFromView, viewFromSearch } from './view'

describe('viewFromSearch', () => {
  it('needs latitude, longitude, and zoom', () => {
    expect(viewFromSearch({ lat: 14.8, lng: 120.8 })).toBeUndefined()
    expect(viewFromSearch({ lat: 14.8, lng: 120.8, zoom: 12 })).toEqual({
      latitude: 14.8,
      longitude: 120.8,
      zoom: 12,
      pitch: 0,
      bearing: 0,
    })
  })
})

describe('searchFromView', () => {
  it('rounds to short, stable values', () => {
    expect(
      searchFromView({
        latitude: 14.8527381,
        longitude: 120.8160444,
        zoom: 12.34567,
        pitch: 54.6,
        bearing: -18.4,
      }),
    ).toEqual({ lat: 14.85274, lng: 120.81604, zoom: 12.35, pitch: 55, bearing: -18 })
  })

  it('keeps the bearing between -180 and 180', () => {
    const view = { latitude: 0, longitude: 0, zoom: 5, pitch: 0 }
    expect(searchFromView({ ...view, bearing: 350 }).bearing).toBe(-10)
    expect(searchFromView({ ...view, bearing: -190 }).bearing).toBe(170)
  })

  it('round-trips through viewFromSearch', () => {
    const search = { lat: 14.85, lng: 120.81, zoom: 13.2, pitch: 55, bearing: -18 }
    expect(searchFromView(viewFromSearch(search)!)).toEqual(search)
  })
})

describe('hexRadiusMeters', () => {
  it('shrinks as you zoom in', () => {
    const radii = [5, 6, 7, 8].map(hexRadiusMeters)
    expect([...radii].sort((a, b) => b - a)).toEqual(radii)
    expect(new Set(radii).size).toBe(4)
  })
})
