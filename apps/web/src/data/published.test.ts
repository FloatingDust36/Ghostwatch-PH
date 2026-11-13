// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { hasRealData, realSource } from '../test/realData'
import { NO_PIN } from './format'
import { openPublicData } from './publicData'
import { withPublished, type PublishedEntry } from './published'

function entry(contractId: string, changes: Partial<PublishedEntry['row']> = {}): PublishedEntry {
  return {
    format: 1,
    record: {
      contract_id: contractId,
      description: `PUBLISHED ${contractId}`,
      band: 1,
      sites: [{}, {}],
      bidders: [],
      red_flags: [],
    } as unknown as PublishedEntry['record'],
    row: {
      award: 1_000_000,
      red_flags: ['budget_zero', 'no_coordinates', 'placeholder_date'],
      band: 1,
      category_group: 'Roads',
      status: 'On-Going',
      ...changes,
    },
    sites: [
      {
        lng: 124.998,
        lat: 7.2546,
        water: 0,
        barangay: '1204708001',
        municipality: '1204708000',
        province: '1204700000',
        region: '1200000000',
      },
      {
        lng: null,
        lat: null,
        water: NO_PIN,
        barangay: null,
        municipality: null,
        province: '1204700000',
        region: '1200000000',
      },
    ],
  }
}

describe.skipIf(!hasRealData)('withPublished, on the real snapshot', () => {
  it('replaces a project with the same contract ID and adds a new one at the end', async () => {
    const data = await openPublicData(realSource())
    const before = data.projects.count
    const sitesBefore = data.sites.count
    const old = (await data.indexOf('24MC0100'))!
    const oldSites = data.sites.start[old + 1] - data.sites.start[old]
    const nextOld = await data.project(old + 1)

    const merged = await withPublished(data, [
      { contract_id: '24MC0100', entry: entry('24MC0100') },
      { contract_id: 'TNEW0001', entry: entry('TNEW0001', { status: 'Completed' }) },
      { contract_id: 'BROKEN', entry: { format: 9 } as unknown as PublishedEntry },
    ])

    expect(merged.projects.count).toBe(before + 1)
    expect(merged.sites.count).toBe(sitesBefore - oldSites + 2 + 2)
    expect(await merged.indexOf('24MC0100')).toBe(old)
    expect(await merged.indexOf('TNEW0001')).toBe(before)
    expect((await merged.ids()).at(-1)).toBe('TNEW0001')
    expect((await merged.descriptions())[old]).toBe('PUBLISHED 24MC0100')
    expect((await merged.project(old)).description).toBe('PUBLISHED 24MC0100')
    expect(await merged.project(old + 1)).toEqual(nextOld)

    const { lookups } = merged.manifest
    expect(merged.projects.band[old]).toBe(1) // worth a closer look: it has red flags
    expect(lookups.statuses[merged.projects.status[before]]).toBe('Completed')
    expect(lookups.category_groups[merged.projects.categoryGroup[old]]).toBe('Roads')
    expect(merged.projects.redFlags[old].toString(2).replace(/0/g, '')).toBe('111')

    const first = merged.sites.start[before]
    expect(merged.sites.start[before + 1] - first).toBe(2)
    expect(merged.sites.project[first]).toBe(before)
    expect(merged.places.provinces[merged.sites.province[first]].psgc).toBe('1204700000')
    expect(merged.places.municipalities[merged.sites.municipality[first]].psgc).toBe('1204708000')
    expect(merged.sites.water[first + 1]).toBe(NO_PIN)
    expect(merged.sites.start[merged.projects.count]).toBe(merged.sites.count)
    expect(merged.manifest.counts.projects).toBe(before + 1)
  })

  it('leaves the data as it is when nothing is published', async () => {
    const data = await openPublicData(realSource())
    expect(await withPublished(data, [])).toBe(data)
  })
})
