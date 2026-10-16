import { describe, expect, it } from 'vitest'
import { NOT_SCORED, SCORE_SCALE, type Points } from '../data'
import { bandWeight, columnHeight, hexHeight, hexShare, mappedPoints } from './layers'

function points(rows: { lng: number; band: number }[]): Points {
  const n = rows.length
  return {
    count: n,
    lng: Float32Array.from(rows, (r) => r.lng),
    lat: Float32Array.from(rows, (r) => (Number.isNaN(r.lng) ? NaN : 14.8)),
    award: new Float32Array(n),
    signals: new Uint16Array(n),
    municipality: new Uint16Array(n),
    score: new Uint8Array(n),
    band: Uint8Array.from(rows, (r) => r.band),
    categoryGroup: new Uint8Array(n),
    region: new Uint8Array(n),
  }
}

describe('mappedPoints', () => {
  it('keeps only projects with a location, and averages their weights', () => {
    const mapped = mappedPoints(
      points([
        { lng: 120.8, band: 2 },
        { lng: NaN, band: 2 },
        { lng: 120.9, band: 0 },
      ]),
    )
    expect([...mapped.index]).toEqual([0, 2])
    expect([...mapped.column]).toEqual([0, -1, 1]) // project -> its column, or -1 if unmapped
    expect(mapped.average).toBeCloseTo((bandWeight(2) + bandWeight(0)) / 2)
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
