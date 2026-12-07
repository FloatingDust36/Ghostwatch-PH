import { beforeAll, describe, expect, it } from 'vitest'
import type { PublicData } from '../data'
import { redFlagKinds } from '../format/redFlags'
import { hasRealData, realData, realProject } from '../test/realData'
import { matches, NO_FILTERS } from './filters'
import { page, PAGE_SIZE, placeText, sortRows, tableRows, type SortValues } from './table'

let data: PublicData
let values: SortValues
beforeAll(async () => {
  if (!hasRealData) return
  data = await realData()
  const { projects, sites, places, manifest } = data
  values = {
    ids: await data.ids(),
    descriptions: await data.descriptions(),
    places: Array.from({ length: projects.count }, (_, i) => placeText(places, sites, i)),
    categories: Array.from(projects.categoryGroup, (g) => manifest.lookups.category_groups[g]),
    projects,
  }
})

const kinds = (i: number) => redFlagKinds(data.projects.redFlags[i])

describe.skipIf(!hasRealData)('placeText, on real projects', () => {
  it('names the city or municipality and province, or what the record gives', async () => {
    const place = async (id: string) =>
      placeText(data.places, data.sites, (await realProject(id)).index)
    expect(await place('24MC0100')).toBe('Matalam, Cotabato')
    expect(await place('15AD0157')).toBe('Ilocos Sur') // no coordinates: its province only
    expect(await place('24A00297')).toBe('') // no components, so no place
  })
})

describe.skipIf(!hasRealData)('the table rows, on the real projects', () => {
  it('lists every project, or those the filters keep (Region III: 24,927)', () => {
    expect(tableRows(data.projects.count, null)).toHaveLength(248_421)
    const region = data.manifest.lookups.regions.indexOf('Region III')
    const kept = matches(data.projects, data.sites, { ...NO_FILTERS, regions: [region] })
    expect(tableRows(data.projects.count, kept.projects)).toHaveLength(24_927)
  })

  it('puts the most red flags first by default: the one with six kinds, then the 85 with five', () => {
    const rows = sortRows(tableRows(data.projects.count, null), DEFAULT, values)
    expect(Array.from(rows.subarray(0, 86), kinds)).toEqual([6, ...Array(85).fill(5)])
    expect(kinds(rows[86])).toBe(4)
    expect(rows[1]).toBeLessThan(rows[2]) // ties keep the contract ID order
  })

  it('sorts by amount either way, with projects missing one last', () => {
    const all = tableRows(data.projects.count, null)
    for (const descending of [true, false]) {
      const rows = sortRows(all, { key: 'amount', descending }, values)
      const amounts = Array.from(rows, (i) => data.projects.award[i])
      const recorded = amounts.filter((a) => !Number.isNaN(a))
      const sign = descending ? -1 : 1
      let outOfOrder = 0 // counted, then checked once: 248,421 expects are too slow
      for (let k = 1; k < recorded.length; k++) {
        if (sign * (recorded[k] - recorded[k - 1]) < 0) outOfOrder++
      }
      expect(outOfOrder).toBe(0)
      expect(amounts.slice(recorded.length).every(Number.isNaN)).toBe(true)
    }
  })

  it('sorts places by name, with projects that have none last', () => {
    const rows = sortRows(tableRows(data.projects.count, null), PLACE, values)
    const first = values.places[rows[0]]
    expect(first.localeCompare('B')).toBeLessThan(0) // starts with A
    expect(values.places[rows[rows.length - 1]]).toBe('')
  })

  it('pages fifty at a time, the last page holding the rest', () => {
    const rows = tableRows(data.projects.count, null)
    const { pages } = page(rows, 0)
    expect(pages).toBe(Math.ceil(248_421 / PAGE_SIZE))
    expect(page(rows, pages - 1).rows).toHaveLength(248_421 % PAGE_SIZE)
    expect(page(rows, pages + 5).rows).toEqual(page(rows, pages - 1).rows) // past the end
  })
})

const DEFAULT = { key: 'redFlags', descending: true } as const
const PLACE = { key: 'place', descending: false } as const
