import { describe, expect, it } from 'vitest'
import { NOT_SCORED, SCORE_SCALE, type Projects, type Sites } from '../data'
import {
  bandWeight,
  columnHeight,
  distinctProjects,
  hexHeight,
  hexShare,
  mappedSites,
} from './layers'

/** Sites (each naming its project, NaN = no map point) and the projects' bands. */
function table(rows: { project: number; lng: number }[], bands: number[]) {
  const projects = {
    count: bands.length,
    band: Uint8Array.from(bands),
    score: new Uint8Array(bands.length),
  } as unknown as Projects
  const sites = {
    count: rows.length,
    lng: Float32Array.from(rows, (r) => r.lng),
    lat: Float32Array.from(rows, (r) => (Number.isNaN(r.lng) ? NaN : 14.8)),
    project: Uint32Array.from(rows, (r) => r.project),
  } as unknown as Sites
  return { sites, projects }
}

describe('mappedSites', () => {
  it('keeps only sites with a map point, averaging each project once', () => {
    const { sites, projects } = table(
      [
        { project: 0, lng: 120.8 },
        { project: 0, lng: 120.81 }, // a second site of the flagged project
        { project: 1, lng: NaN },
        { project: 2, lng: 120.9 },
      ],
      [2, 2, 0],
    )
    const mapped = mappedSites(sites, projects)
    expect([...mapped.index]).toEqual([0, 1, 3])
    expect([...mapped.column]).toEqual([0, 1, -1, 2]) // site -> its column, or -1
    expect(mapped.projectCount).toBe(2)
    expect(mapped.average).toBeCloseTo((bandWeight(2) + bandWeight(0)) / 2)
  })

  it('keeps only sites that pass the filters, averaging over the same set', () => {
    const { sites, projects } = table(
      [
        { project: 0, lng: 120.8 },
        { project: 1, lng: 120.9 },
      ],
      [2, 0],
    )
    const mapped = mappedSites(sites, projects, Uint8Array.from([1, 0]))
    expect([...mapped.index]).toEqual([0])
    expect([...mapped.column]).toEqual([0, -1])
    expect(mapped.average).toBeCloseTo(bandWeight(2))
  })
})

describe('distinctProjects', () => {
  it('counts a project with several sites in one hex once', () => {
    expect(distinctProjects([0, 1, 2], Uint32Array.from([7, 7, 9])).sort()).toEqual([7, 9])
    expect(distinctProjects([2], Uint32Array.from([7, 7, 9]))).toEqual([9])
  })
})

describe('columnHeight', () => {
  it('rises with the score and keeps unscored projects low but visible', () => {
    expect(columnHeight(0)).toBeGreaterThan(0)
    expect(columnHeight(SCORE_SCALE)).toBeGreaterThan(columnHeight(SCORE_SCALE / 2))
    expect(columnHeight(NOT_SCORED)).toBeLessThan(columnHeight(0))
  })
})

describe('hex values', () => {
  const average = 0.054 // about the mock data's national average weight

  function area(flagged: number, total: number) {
    const band = Uint8Array.from({ length: total }, (_, k) => (k < flagged ? 2 : 0))
    return { band, projects: Array.from({ length: total }, (_, k) => k) }
  }

  it('keeps a small area with one flagged project calm', () => {
    const { band, projects } = area(1, 5)
    expect(hexShare(projects, band, average)).toBeLessThan(average * 1.5)
  })

  it('marks a large area with many flagged projects as much higher than usual', () => {
    const { band, projects } = area(60, 300)
    expect(hexShare(projects, band, average)).toBeGreaterThan(average * 2)
  })

  it('stays at the average for an empty area', () => {
    expect(hexShare([], new Uint8Array(), average)).toBeCloseTo(average)
  })

  it('grows height with the number of flagged projects, compressed', () => {
    const many = area(100, 1000)
    const few = area(25, 1000)
    expect(hexHeight(many.projects, many.band)).toBe(10)
    expect(hexHeight(few.projects, few.band)).toBe(5)
  })
})
