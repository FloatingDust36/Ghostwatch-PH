import { beforeAll, describe, expect, it } from 'vitest'
import type { PublicData } from '../data'
import { redFlagKinds } from '../format/redFlags'
import { hasRealData, realData, realProject } from '../test/realData'
import {
  columnHeight,
  CountryHexagonLayer,
  distinctProjects,
  hexHeight,
  hexPerProject,
  mappedSites,
  METERS_PER_KIND,
} from './layers'

let data: PublicData
beforeAll(async () => {
  if (hasRealData) data = await realData()
})

const kindsOf = async (id: string) =>
  redFlagKinds(data.projects.redFlags[(await realProject(id)).index])

describe.skipIf(!hasRealData)('mappedSites, on the real sites', () => {
  it('keeps only sites with a pin, averaging each project once', () => {
    const mapped = mappedSites(data.sites, data.projects)
    expect(mapped.index).toHaveLength(284_202 - 32_519) // every site with coordinates
    expect(mapped.projectCount).toBe(data.manifest.counts.mapped)
    const notDrawn = [...mapped.column].filter((c) => c < 0).length
    expect(notDrawn).toBe(32_519)
    let total = 0
    const seen = new Set<number>()
    for (const row of mapped.index) seen.add(data.sites.project[row])
    for (const p of seen) total += redFlagKinds(data.projects.redFlags[p])
    expect(mapped.average).toBeCloseTo(total / seen.size)
  })

  it('keeps only sites that pass the filters, averaging over the same set', () => {
    const region = data.manifest.lookups.regions.indexOf('Region III')
    const include = data.sites.region.map((r) => (r === region ? 1 : 0))
    const mapped = mappedSites(data.sites, data.projects, include)
    expect(mapped.index.length).toBeGreaterThan(0)
    for (const row of mapped.index) expect(data.sites.region[row]).toBe(region)
  })
})

describe.skipIf(!hasRealData)('distinctProjects, on real sites', () => {
  it('counts a project with several sites in one hex once (24MC0100, 12 sites)', async () => {
    const { index } = await realProject('24MC0100')
    const rows = Array.from({ length: 12 }, (_, k) => data.sites.start[index] + k)
    expect(distinctProjects(rows, data.sites.project)).toEqual([index])
  })
})

describe.skipIf(!hasRealData)('column height, by kinds of red flag', () => {
  it('counts each kind once, however many components raise it', async () => {
    expect(await kindsOf('19C00039')).toBe(0)
    expect(await kindsOf('22FC0015')).toBe(1)
    expect(await kindsOf('24MC0100')).toBe(1) // 6 entries, one kind
    expect(await kindsOf('15BD0114')).toBe(3) // 36 entries, three kinds
  })

  it('keeps projects with no red flags low but visible, and rises one step per kind', async () => {
    expect(columnHeight(await kindsOf('19C00039'))).toBe(30)
    expect(columnHeight(await kindsOf('22FC0015'))).toBe(30 + METERS_PER_KIND)
    expect(columnHeight(await kindsOf('15BD0114'))).toBe(30 + 3 * METERS_PER_KIND)
  })
})

describe.skipIf(!hasRealData)('hex values, on real projects', () => {
  const flags = () => data.projects.redFlags
  const withKinds = (kinds: number) => {
    const out: number[] = []
    for (let i = 0; i < data.projects.count; i++)
      if (redFlagKinds(flags()[i]) === kinds) out.push(i)
    return out
  }

  it('compares with every pinned project: 5,279 kinds of red flag over 214,747', () => {
    const { average } = mappedSites(data.sites, data.projects)
    expect(average).toBeCloseTo(5_279 / 214_747)
    expect(hexPerProject([], flags(), average)).toBeCloseTo(average)
  })

  it('keeps an area of projects with no red flags calm, and the 19 with three kinds high', () => {
    const { average } = mappedSites(data.sites, data.projects)
    expect(hexPerProject(withKinds(0).slice(0, 5), flags(), average)).toBeLessThan(average)
    const three = withKinds(3)
    expect(three).toHaveLength(19)
    expect(hexPerProject(three, flags(), average)).toBeGreaterThan(average * 2)
  })

  it('keeps a few projects near the average, and many flagged ones well above it', () => {
    const { average } = mappedSites(data.sites, data.projects)
    const few = [...withKinds(0).slice(0, 4), withKinds(1)[0]] // 5 projects, 1 kind
    expect(hexPerProject(few, flags(), average)).toBeLessThan(average * 1.5)
    const many = [...withKinds(0).slice(0, 150), ...withKinds(1).slice(0, 150)] // 300, 150 kinds
    expect(hexPerProject(many, flags(), average)).toBeGreaterThan(average * 2)
  })

  it('grows height with the kinds of red flag, compressed', async () => {
    const two = [(await realProject('22FC0015')).index, (await realProject('15BD0114')).index]
    expect(hexHeight(two, data.projects.redFlags)).toBe(2) // 1 + 3 kinds
    expect(hexHeight([(await realProject('19C00039')).index], data.projects.redFlags)).toBe(0)
  })
})

describe('CountryHexagonLayer', () => {
  it('lays its grid from the whole country, whatever sites it is given', () => {
    const near = new CountryHexagonLayer({ id: 'near', data: [1, 2, 3] })
    const all = new CountryHexagonLayer({ id: 'all', data: [] })
    expect(near.getBounds()).toEqual([
      [116.9, 4.6],
      [126.6, 21.1],
    ])
    expect(all.getBounds()).toEqual(near.getBounds())
  })
})
