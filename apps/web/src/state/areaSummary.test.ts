import { describe, expect, it } from 'vitest'
import type { Projects, Sites } from '../data'
import { summarize, summaryText, type Area } from './areaSummary'

// Five projects. 0: flagged, two sites in municipality 7. 1: no award, one site in municipality 7 with no map
// point. 2: one site in municipality 7. 3: flagged, one site in municipality 9 (region 3). 4: not yet bid, no sites.
const projects = {
  count: 5,
  band: Uint8Array.from([2, 0, 1, 2, 255]),
  award: Float32Array.from([1_000_000, NaN, 2_500_000, 9_000_000, NaN]),
} as unknown as Projects
const sites = {
  count: 5,
  project: Uint32Array.from([0, 0, 1, 2, 3]),
  lng: Float32Array.from([120.8, 120.81, NaN, 120.82, 121]),
  barangay: Uint16Array.from([70, 71, 72, 70, 90]),
  municipality: Uint16Array.from([7, 7, 7, 7, 9]),
  province: Uint8Array.from([5, 5, 5, 5, 6]),
  region: Uint8Array.from([2, 2, 2, 2, 3]),
  start: Uint32Array.from([0, 2, 3, 4, 5, 5]),
} as unknown as Sites
const town: Area = { kind: 'municipality', index: 7, name: 'Malolos City' }

describe('summarize', () => {
  it('counts each project once, with its whole contract value', () => {
    expect(summarize(projects, sites, town, null)).toEqual({
      projects: 3,
      flagged: 1,
      contracts: 3_500_000,
      unpinned: [1],
    })
  })

  it('follows the filters', () => {
    const matches = {
      projects: Uint8Array.from([0, 1, 1, 1, 1]),
      sites: Uint8Array.from([0, 0, 1, 1, 1]),
      count: 4,
    }
    expect(summarize(projects, sites, town, matches)).toMatchObject({
      projects: 2,
      flagged: 0,
      contracts: 2_500_000,
    })
  })

  it('covers a region, and the whole country including projects with no sites', () => {
    const region = summarize(
      projects,
      sites,
      { kind: 'region', index: 3, name: 'Region IV-A' },
      null,
    )
    expect(region.projects).toBe(1)
    const country = summarize(projects, sites, { kind: 'country', name: 'Philippines' }, null)
    expect(country.projects).toBe(5)
    expect(country.unpinned).toEqual([1, 4])
  })

  it('covers a province, and a single barangay', () => {
    const bulacan = summarize(
      projects,
      sites,
      { kind: 'province', index: 5, name: 'Bulacan' },
      null,
    )
    expect(bulacan.projects).toBe(3)
    const barangay: Area = { kind: 'barangay', index: 70, municipality: 7, name: 'Brgy. Atlag' }
    expect(summarize(projects, sites, barangay, null)).toMatchObject({ projects: 2, flagged: 1 })
  })
})

describe('summaryText', () => {
  const s = { projects: 1240, flagged: 38, contracts: 6.2e9, unpinned: [] }

  it('reads as one line', () => {
    expect(summaryText(town, s, false)).toBe(
      'Malolos City · 1,240 projects · 38 worth a closer look · ₱6.2B in contracts',
    )
  })

  it('says "matching" while filtering, and handles none and one', () => {
    expect(summaryText(town, { ...s, projects: 0 }, true)).toBe(
      'Malolos City · no matching projects',
    )
    expect(summaryText(town, { ...s, projects: 1 }, true)).toContain('1 matching project ·')
  })
})
