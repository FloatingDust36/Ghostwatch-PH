import { beforeAll, describe, expect, it } from 'vitest'
import type { PublicData } from '../data'
import { hasRealData, realData, realProject } from '../test/realData'
import {
  filterOptions,
  filtersFromSearch,
  isFiltering,
  matches,
  NO_FILTERS,
  searchFromFilters,
  slug,
  toggle,
} from './filters'

// Counts computed separately, in Python, from the same published files (data/public/v2).
let data: PublicData
beforeAll(async () => {
  if (hasRealData) data = await realData()
})
const group = (name: string) => data.manifest.lookups.category_groups.indexOf(name)
const flag = (code: string) => data.manifest.lookups.red_flags.indexOf(code as never)
const REGION_III = 4
const count = (f: typeof NO_FILTERS) => matches(data.projects, data.sites, f).count

describe('slug', () => {
  it('makes readable link words', () => {
    expect(slug('Region III')).toBe('region-iii')
    expect(slug('Flood Control and Drainage')).toBe('flood-control-and-drainage')
    expect(slug('far_offshore')).toBe('far-offshore')
  })
})

describe.skipIf(!hasRealData)('filters in links, with the real lookups', () => {
  it('round-trips through readable words', () => {
    const filters = {
      groups: [group('Roads'), group('Flood Control and Drainage')],
      regions: [REGION_III],
      bands: [1],
      redFlags: [flag('far_offshore')],
    }
    const words = searchFromFilters(filters, data.manifest)
    expect(words).toEqual({
      category: 'roads,flood-control-and-drainage',
      region: 'region-iii',
      band: 'worth-a-closer-look',
      flag: 'far-offshore',
    })
    expect(filtersFromSearch(words, data.manifest)).toEqual(filters)
  })

  it('ignores unknown or repeated words', () => {
    expect(filtersFromSearch({ category: 'roads,spaceships,roads' }, data.manifest).groups).toEqual(
      [group('Roads')],
    )
  })

  it('leaves empty lists out of the link', () => {
    expect(searchFromFilters(NO_FILTERS, data.manifest)).toEqual({
      category: undefined,
      region: undefined,
      band: undefined,
      flag: undefined,
    })
  })

  it('offers every red flag by its short name', () => {
    const options = filterOptions(data.manifest).redFlags
    expect(options).toHaveLength(15)
    expect(options[flag('far_offshore')].label).toBe('Coordinates far out at sea')
  })

  it('reads regions as labels but keeps DPWH names in links', () => {
    const central = filterOptions(data.manifest, data.places).regions[REGION_III]
    expect(central).toEqual({
      value: REGION_III,
      label: 'Central Luzon (Region III)',
      slug: 'region-iii',
    })
  })
})

describe.skipIf(!hasRealData)('matches, on the real projects', () => {
  it('shows everything without filters, including projects with no components', () => {
    expect(count(NO_FILTERS)).toBe(248_421)
    expect(isFiltering(NO_FILTERS)).toBe(false)
  })

  it('matches any option within a kind, and all kinds together', () => {
    expect(count({ ...NO_FILTERS, groups: [group('Roads')] })).toBe(87_897)
    expect(
      count({ ...NO_FILTERS, groups: [group('Roads'), group('Flood Control and Drainage')] }),
    ).toBe(121_952)
    expect(count({ ...NO_FILTERS, groups: [group('Roads')], regions: [REGION_III] })).toBe(8_488)
    expect(count({ ...NO_FILTERS, groups: [group('Roads')], bands: [1] })).toBe(48_627)
  })

  it('matches a region by where sites are, showing only those sites', async () => {
    const m = matches(data.projects, data.sites, { ...NO_FILTERS, regions: [REGION_III] })
    expect(m.count).toBe(24_927)
    expect(m.sites.reduce((n, shown) => n + shown, 0)).toBe(27_576)
    // 24MC0100 is in Cotabato, Region XII: not shown under Region III, though labelled Region VI
    const { index } = await realProject('24MC0100')
    expect(m.projects[index]).toBe(0)
  })

  it('filters by the red flags raised', async () => {
    expect(count({ ...NO_FILTERS, redFlags: [flag('far_offshore')] })).toBe(58)
    expect(count({ ...NO_FILTERS, redFlags: [flag('far_offshore'), flag('budget_zero')] })).toBe(
      7_323,
    )
    const m = matches(data.projects, data.sites, {
      ...NO_FILTERS,
      redFlags: [flag('far_offshore')],
    })
    expect(m.projects[(await realProject('22FC0015')).index]).toBe(1)
    expect(count({ ...NO_FILTERS, bands: [1] })).toBe(151_621)
  })

  it('toggles an option in and out', () => {
    expect(toggle([1], 2)).toEqual([1, 2])
    expect(toggle([1, 2], 1)).toEqual([2])
  })
})
