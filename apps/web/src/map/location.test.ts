import { describe, expect, it } from 'vitest'
import { insidePhilippinesArea, locationProblem } from './location'

describe('locationProblem', () => {
  it('tells a refused permission apart from other failures', () => {
    expect(locationProblem(1)).toMatch(/turned off for this site/)
    expect(locationProblem(2)).toMatch(/couldn’t be found/)
    expect(locationProblem(3)).toMatch(/couldn’t be found/)
  })
})

describe('insidePhilippinesArea', () => {
  it('accepts places in the Philippines, including the far islands', () => {
    expect(insidePhilippinesArea(120.81, 14.84)).toBe(true) // Malolos
    expect(insidePhilippinesArea(121.97, 20.45)).toBe(true) // Batanes
    expect(insidePhilippinesArea(119.78, 5.04)).toBe(true) // Tawi-Tawi
  })

  it('rejects places far outside', () => {
    expect(insidePhilippinesArea(139.76, 35.68)).toBe(false) // Tokyo
    expect(insidePhilippinesArea(-122.4, 37.8)).toBe(false) // San Francisco
  })
})
