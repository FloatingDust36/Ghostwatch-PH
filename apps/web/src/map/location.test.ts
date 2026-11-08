import { describe, expect, it } from 'vitest'
import { hasRealData, realData, realProject } from '../test/realData'
import { insidePhilippinesArea, locationProblem } from './location'

describe('locationProblem', () => {
  it('tells a refused permission apart from other failures', () => {
    expect(locationProblem(1)).toMatch(/turned off for this site/)
    expect(locationProblem(2)).toMatch(/couldn’t be found/)
    expect(locationProblem(3)).toMatch(/couldn’t be found/)
  })
})

describe.skipIf(!hasRealData)('insidePhilippinesArea', () => {
  it('accepts every barangay in the country, the farthest islands included', async () => {
    const barangays = await (await realData()).barangays()
    expect(barangays.filter((b) => !insidePhilippinesArea(...b.center))).toEqual([])
  })

  it('accepts a project pinned far out at sea (22FC0015)', async () => {
    const [site] = (await realProject('22FC0015')).project.sites
    expect(insidePhilippinesArea(site.longitude!, site.latitude!)).toBe(true)
  })

  it('rejects places far outside', () => {
    expect(insidePhilippinesArea(139.76, 35.68)).toBe(false) // Tokyo
    expect(insidePhilippinesArea(-122.4, 37.8)).toBe(false) // San Francisco
  })
})
