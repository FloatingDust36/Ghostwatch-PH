import { beforeAll, describe, expect, it } from 'vitest'
import type { Projects, PublicData } from '../data'
import { mappedSites } from '../map/layers'
import { describePlace } from '../map/places'
import { hasRealData, realData, realLookup } from '../test/realData'
import { matches, NO_FILTERS } from './filters'
import {
  areaInView,
  areaToFocus,
  comparison,
  mostFlaggedFirst,
  summarize,
  type Area,
  type Summary,
} from './areaSummary'

// Counts computed separately, in Python, from the same published files (data/public/v2).
let data: PublicData
let malolos: Extract<Area, { kind: 'municipality' }>
beforeAll(async () => {
  if (!hasRealData) return
  data = await realData()
  const index = data.places.municipalities.findIndex((m) => m.name === 'City of Malolos')
  malolos = { kind: 'municipality', index, name: 'Malolos City' }
})

const province = (name: string): Area => ({
  kind: 'province',
  index: data.places.provinces.findIndex((p) => p.name === name),
  name,
})

describe.skipIf(!hasRealData)('areaInView, on the real places', () => {
  it('over the sea, describes the coast the center pin names (off Mogpog, Marinduque)', async () => {
    const lookup = await realLookup()
    const [lng, lat] = [121.67628, 13.66147] // between Marinduque and Quezon
    expect(describePlace(lookup, lng, lat, 5)).toMatchObject({
      primary: 'Off the coast',
      secondary: 'of Mogpog, Marinduque',
    })
    expect(areaInView(data.places, lookup, lng, lat, 5)).toMatchObject({
      kind: 'municipality',
      name: 'Mogpog',
    })
    expect(areaInView(data.places, lookup, lng, lat, 4)).toMatchObject({ name: 'Marinduque' })
    expect(areaInView(data.places, lookup, lng, lat, 0)).toEqual({
      kind: 'country',
      name: 'Philippines',
    })
  })
})

describe.skipIf(!hasRealData)('areaToFocus, on the real places', () => {
  it('puts the place under the pin in focus, on land only', async () => {
    const lookup = await realLookup()
    const malolos = [120.8114, 14.8433] as const // Malolos City
    expect(areaToFocus(data.places, lookup, ...malolos, 6)).toMatchObject({
      kind: 'municipality',
      name: 'Malolos City',
    })
    expect(areaToFocus(data.places, lookup, ...malolos, 4)).toMatchObject({ name: 'Bulacan' })
    expect(areaToFocus(data.places, lookup, ...malolos, 0)).toBeNull() // the whole country
    expect(areaToFocus(data.places, lookup, 121.67628, 13.66147, 5)).toBeNull() // off Mogpog
  })
})

describe.skipIf(!hasRealData)('summarize, on real areas', () => {
  it('counts each project once, with its whole contract value (Malolos City)', () => {
    const s = summarize(data.projects, data.sites, malolos, null)
    expect(s.projects).toBe(396)
    expect(s.flagged).toBe(4) // with any red flag (ADR 0041)
    expect(s.contracts).toBeCloseTo(12_165_676_870.625, 0)
    expect(s.unpinned).toEqual([]) // a city or municipality only counts sites placed by their pins
  })

  it('follows the filters (Malolos City, roads only)', () => {
    const roads = data.manifest.lookups.category_groups.indexOf('Roads')
    const kept = matches(data.projects, data.sites, { ...NO_FILTERS, groups: [roads] })
    expect(summarize(data.projects, data.sites, malolos, kept).projects).toBe(97)
  })

  it('counts a province’s projects without a pin there (Camarines Norte, Bulacan)', () => {
    const camarines = summarize(data.projects, data.sites, province('Camarines Norte'), null)
    expect(camarines.projects).toBe(2_198)
    expect(camarines.unpinned).toHaveLength(426)
    const bulacan = summarize(data.projects, data.sites, province('Bulacan'), null)
    expect(bulacan.projects).toBe(6_578)
    expect(bulacan.unpinned).toHaveLength(567)
  })

  it('covers a region, a single barangay, and the whole country', async () => {
    const region3: Area = { kind: 'region', index: 4, name: 'Central Luzon (Region III)' }
    const r = summarize(data.projects, data.sites, region3, null)
    expect([r.projects, r.unpinned.length]).toEqual([24_927, 3_066])
    const list = await data.barangays()
    const atlag = list.findIndex((b) => b.name === 'Atlag' && b.municipality === malolos.index)
    const area: Area = {
      kind: 'barangay',
      index: atlag,
      municipality: malolos.index,
      name: 'Brgy. Atlag',
    }
    expect(summarize(data.projects, data.sites, area, null).projects).toBe(7)
    const country = summarize(
      data.projects,
      data.sites,
      { kind: 'country', name: 'Philippines' },
      null,
    )
    expect(country.projects).toBe(248_421)
    expect(country.flagged).toBe(38_892)
    expect(country.unpinned).toHaveLength(data.manifest.counts.unmapped) // 33,674
  })
})

describe.skipIf(!hasRealData)('comparing a place with the country, on real data', () => {
  it('says a city’s red flags per project as a multiple of the national average', () => {
    const average = mappedSites(data.sites, data.projects).average
    const s = summarize(data.projects, data.sites, malolos, null)
    expect(s.all).toHaveLength(s.projects)
    const c = comparison(s, average)!
    expect(c.ratio).toBeGreaterThan(0)
    expect([
      'lower than usual',
      'about usual',
      'higher than usual',
      'much higher than usual',
    ]).toContain(c.words)
    // The whole country, counted as the map draws it, is the average itself.
    const country = summarize(
      data.projects,
      data.sites,
      { kind: 'country', name: 'Philippines' },
      null,
    )
    expect(comparison(country, average)!.ratio).toBeCloseTo(1, 5)
  })
})

describe('comparison and ordering', () => {
  const summary = (projects: number, kinds: number): Summary => ({
    projects,
    pinnedProjects: projects,
    pinnedKinds: kinds,
    flagged: 0,
    contracts: 0,
    unpinned: [],
    all: [],
  })

  it('pulls a small place toward the national average, and words the multiple like the hex-bins', () => {
    expect(comparison(summary(0, 0), 0.2)).toBeNull()
    expect(comparison(summary(2, 6), 0.2)!.words).toBe('about usual') // two projects: stays calm
    expect(comparison(summary(1000, 500), 0.2)!.words).toBe('much higher than usual') // 2× and more
    expect(comparison(summary(1000, 330), 0.2)!.words).toBe('higher than usual')
    expect(comparison(summary(1000, 100), 0.2)!.words).toBe('lower than usual')
  })

  it('lists the most red flags first, then the biggest contracts', () => {
    const projects = {
      count: 3,
      redFlags: Uint32Array.from([0b1, 0b111, 0b1]),
      award: Float32Array.from([5, 1, 9]),
    } as unknown as Projects
    expect(mostFlaggedFirst([0, 1, 2], projects)).toEqual([1, 2, 0])
  })
})
