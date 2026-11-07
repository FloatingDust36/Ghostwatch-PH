import { describe, expect, it } from 'vitest'
import { NOT_SCORED, type Manifest, type Projects, type Sites } from '../data'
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

const manifest = {
  lookups: {
    category_groups: ['Buildings and Facilities', 'Roads', 'Flood Control and Drainage', 'Other'],
    regions: ['National Capital Region', 'Region III'],
    bands: ['Nothing unusual', 'A few red flags', 'Worth a closer look'],
    signals: ['few_bidders', 'near_ceiling', 'fast_finish'],
  },
} as unknown as Manifest

// Four projects: a flagged road with one bidder and sites in Region III and NCR; an NCR
// building; an unscored road not yet bid (no sites); a Region III building.
const projects = {
  count: 4,
  categoryGroup: Uint8Array.from([1, 0, 1, 0]),
  band: Uint8Array.from([2, 0, NOT_SCORED, 0]),
  signals: Uint16Array.from([0b011, 0, 0, 0]),
} as unknown as Projects
const sites = {
  count: 4,
  project: Uint32Array.from([0, 0, 1, 3]),
  region: Uint8Array.from([1, 0, 0, 1]),
  start: Uint32Array.from([0, 2, 3, 3, 4]),
} as unknown as Sites
const showing = (f: typeof NO_FILTERS) => {
  const m = matches(projects, sites, f)
  return [0, 1, 2, 3].filter((i) => m.projects[i])
}

describe('slug', () => {
  it('makes readable link words', () => {
    expect(slug('Region III')).toBe('region-iii')
    expect(slug('Flood Control and Drainage')).toBe('flood-control-and-drainage')
    expect(slug('few_bidders')).toBe('few-bidders')
  })
})

describe('filters in links', () => {
  it('round-trips through readable words', () => {
    const filters = { groups: [1, 2], regions: [1], bands: [2, NOT_SCORED], signals: [0] }
    const words = searchFromFilters(filters, manifest)
    expect(words).toEqual({
      category: 'roads,flood-control-and-drainage',
      region: 'region-iii',
      band: 'worth-a-closer-look,not-yet-scored',
      signal: 'few-bidders',
    })
    expect(filtersFromSearch(words, manifest)).toEqual(filters)
  })

  it('ignores unknown or repeated words', () => {
    expect(filtersFromSearch({ category: 'roads,spaceships,roads' }, manifest).groups).toEqual([1])
  })

  it('leaves empty lists out of the link', () => {
    expect(searchFromFilters(NO_FILTERS, manifest)).toEqual({
      category: undefined,
      region: undefined,
      band: undefined,
      signal: undefined,
    })
  })
})

describe('region options', () => {
  it('read as labels but keep DPWH names in links', () => {
    const places = {
      regions: [
        { label: 'National Capital Region (NCR)' },
        { label: 'Central Luzon (Region III)' },
      ],
    }
    const [, central] = filterOptions(manifest, places as never).regions
    expect(central).toEqual({ value: 1, label: 'Central Luzon (Region III)', slug: 'region-iii' })
  })
})

describe('matches', () => {
  it('shows everything without filters, including projects with no sites', () => {
    expect(showing(NO_FILTERS)).toEqual([0, 1, 2, 3])
    expect(matches(projects, sites, NO_FILTERS).count).toBe(4)
    expect(isFiltering(NO_FILTERS)).toBe(false)
  })

  it('matches any option within a kind, and all kinds together', () => {
    expect(showing({ ...NO_FILTERS, groups: [1] })).toEqual([0, 2])
    expect(showing({ ...NO_FILTERS, groups: [0, 1] })).toEqual([0, 1, 2, 3])
    expect(showing({ ...NO_FILTERS, groups: [1], regions: [1], bands: [2] })).toEqual([0])
  })

  it('matches a region by where sites are built, showing only those sites', () => {
    expect(showing({ ...NO_FILTERS, regions: [0] })).toEqual([0, 1]) // project 0 has an NCR site
    expect(showing({ ...NO_FILTERS, regions: [1] })).toEqual([0, 3])
    const m = matches(projects, sites, { ...NO_FILTERS, regions: [1] })
    expect([...m.sites]).toEqual([1, 0, 0, 1]) // project 0's NCR site is hidden
  })

  it('filters by signals that fired, and by not-yet-scored', () => {
    expect(showing({ ...NO_FILTERS, signals: [1] })).toEqual([0])
    expect(showing({ ...NO_FILTERS, bands: [NOT_SCORED] })).toEqual([2])
  })

  it('toggles an option in and out', () => {
    expect(toggle([1], 2)).toEqual([1, 2])
    expect(toggle([1, 2], 1)).toEqual([2])
  })
})
