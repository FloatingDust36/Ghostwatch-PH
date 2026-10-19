import { describe, expect, it } from 'vitest'
import { levelAt } from './levels'

describe('levelAt', () => {
  it('climbs from the country down to the barangay as the map zooms in', () => {
    expect(levelAt(0)).toBe('country')
    expect(levelAt(0.9)).toBe('country')
    expect(levelAt(1)).toBe('region')
    expect(levelAt(2.9)).toBe('region')
    expect(levelAt(3)).toBe('province')
    expect(levelAt(5)).toBe('municipality')
    expect(levelAt(7.9)).toBe('municipality')
    expect(levelAt(8)).toBe('barangay')
    expect(levelAt(15)).toBe('barangay')
  })
})
