import { describe, expect, it } from 'vitest'
import {
  countryZoom,
  columnRadiusMeters,
  hexRadiusMeters,
  isNationalView,
  nationalCenter,
  searchFromView,
  viewFromSearch,
} from './view'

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

describe('hexRadiusMeters and columnRadiusMeters', () => {
  it('shrinks as you zoom in, the last hex-bins close to the first columns', () => {
    const radii = [0, 1, 2, 3, 5, 6, 7].map(hexRadiusMeters)
    expect([...radii].sort((a, b) => b - a)).toEqual(radii)
    expect(new Set(radii).size).toBe(7)
    expect(hexRadiusMeters(7)).toBe(250)
    expect([8, 9, 10, 15].map(columnRadiusMeters)).toEqual([80, 56, 40, 40])
    expect(hexRadiusMeters(7) / columnRadiusMeters(8)).toBeLessThan(4)
  })
})

describe('countryZoom', () => {
  it('matches MapLibre fitting the country at the opening angle', () => {
    // Measured with map.cameraForBounds(PHILIPPINES, { padding: 16, bearing: -18 }) in Edge.
    expect(countryZoom(1920, 910)).toBeCloseTo(5.01, 2)
    expect(countryZoom(1280, 720)).toBeCloseTo(4.659, 2)
    expect(countryZoom(390, 844)).toBeCloseTo(4.12, 2)
    expect(countryZoom(800, 1280)).toBeCloseTo(5.221, 2)
  })
})

describe('nationalCenter', () => {
  it('is the middle of the country on the map, where a fit centers it', () => {
    const { longitude, latitude } = nationalCenter()
    expect(longitude).toBeCloseTo(121.75, 5)
    expect(latitude).toBeCloseTo(12.9867, 3) // north of the plain average (12.85): Mercator
  })
})

describe('isNationalView', () => {
  const national = { ...nationalCenter(), zoom: 0, pitch: 0, bearing: 0 }

  it('is the whole country, flat and north up', () => {
    expect(isNationalView(national)).toBe(true)
    expect(isNationalView({ ...national, pitch: 0.2, bearing: -0.3 })).toBe(true) // as the link rounds
  })

  it('is not any other zoom, angle, or center', () => {
    expect(isNationalView({ ...national, zoom: 1 })).toBe(false)
    expect(isNationalView({ ...national, pitch: 55, bearing: -18 })).toBe(false)
    expect(isNationalView({ ...national, latitude: national.latitude + 0.5 })).toBe(false)
  })
})
