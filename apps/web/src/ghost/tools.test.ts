import { beforeAll, describe, expect, it } from 'vitest'
import type { PublicData } from '../data'
import { normalize } from '../map/municipalities'
import { BAND_RULES } from '../format/siteText'
import { searchDescriptions } from '../search/search'
import { summarize } from '../state/areaSummary'
import { matches, NO_FILTERS } from '../state/filters'
import { hasRealData, realData } from '../test/realData'
import {
  areaOf,
  areaSummary,
  explain,
  findPlace,
  getProject,
  listProjects,
  searchProjects,
  ToolError,
  toFilters,
  trackReportStatus,
  type ToolContext,
} from './tools'

let data: PublicData
let ctx: ToolContext
const CEBU = '0702200000' // the province (PSA)

beforeAll(async () => {
  if (!hasRealData) return
  data = await realData()
  const lines = (await data.descriptions()).map(normalize)
  ctx = {
    data,
    filters: NO_FILTERS,
    focus: null,
    searchDescriptions: async (words, limit) =>
      searchDescriptions(lines, words, limit).map((index) => ({ index })),
    // Network lookups: not reached in unit tests (the card's own tests cover them).
    processingReports: () => Promise.reject(new Error('offline')),
    publishedCount: () => Promise.reject(new Error('offline')),
    trackReport: async () => null,
  }
})

describe.skipIf(!hasRealData)("Ghost's tools, on the real data", () => {
  it('finds Cebu the province and Cebu City, each with its code', async () => {
    const { places } = await findPlace(data, 'Cebu')
    expect(places).toContainEqual(expect.objectContaining({ code: CEBU, level: 'province' }))
    expect(places).toContainEqual(
      expect.objectContaining({ name: 'Cebu City', level: 'city or municipality' }),
    )
  })

  it('counts a place exactly as the area summary does', async () => {
    const area = await areaOf(data, CEBU)
    const screen = summarize(data.projects, data.sites, area, null)
    const ghost = await areaSummary(ctx, CEBU)
    expect(ghost.projects).toBe(screen.projects)
    expect((ghost.bands as Record<string, number>)['Worth a closer look']).toBe(screen.flagged)
    expect(ghost.pesos_in_contracts).toBe(Math.round(screen.contracts))
    expect(ghost.not_pinned).toBe(screen.unpinned.length)
    const bands = Object.values(ghost.bands as Record<string, number>)
    expect(bands.reduce((a, b) => a + b, 0)).toBe(screen.projects)
  })

  it('counts under filters as the map does', async () => {
    const f = toFilters(data, { bands: ['Worth a closer look'] }, NO_FILTERS)
    const screen = summarize(
      data.projects,
      data.sites,
      await areaOf(data, 'PH'),
      matches(data.projects, data.sites, f),
    )
    const ghost = await areaSummary(ctx, 'PH', { bands: ['Worth a closer look'] })
    expect(ghost.projects).toBe(screen.projects)
    expect(ghost.filters).toMatchObject({ bands: ['Worth a closer look'] })
  })

  it('lists the projects with the most red flags first', async () => {
    const listed = await listProjects(ctx, CEBU, undefined, 'most_red_flags', 5)
    const rows = listed.projects as { red_flags: string[]; contract_id: string }[]
    expect(rows).toHaveLength(5)
    expect(rows[0].red_flags.length).toBeGreaterThanOrEqual(rows[4].red_flags.length)
    expect(listed.total).toBe((await areaSummary(ctx, CEBU)).projects)
  })

  it("reads a project's red flags in the card's words", async () => {
    const project = await getProject(ctx, '24mc0100')
    expect(project.contract_id).toBe('24MC0100')
    expect(project.band).toBe('Worth a closer look')
    expect(project.red_flags.some((f) => f.what.includes('CAPIZ'))).toBe(true)
    expect(project.processing_findings).toBe('Could not be loaded')
    await expect(getProject(ctx, 'ZZ999999')).rejects.toThrow(ToolError)
  })

  it('searches descriptions, within a place', async () => {
    const found = await searchProjects(ctx, 'rainwater collector', CEBU)
    const rows = found.projects as { description: string }[]
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => /rain ?water/i.test(r.description))).toBe(true)
  })

  it("explains in the site's own words", () => {
    const bands = explain(data, 'bands')
    expect(bands).toMatchObject({
      bands: { 'Worth a closer look': BAND_RULES[1] },
    })
    expect(explain(data, 'red_flags', 'budget_zero')).toMatchObject({
      checks: 'The budget is recorded as ₱0.',
    })
  })

  it("never reads a report's text, only its status", async () => {
    expect(await trackReportStatus(ctx, 'ABCD-1234')).toEqual({
      found: false,
      note: 'No report has that code. Check it and try again.',
    })
  })

  it('refuses unknown places and filters with a reason the model can act on', async () => {
    await expect(areaOf(data, '9999999999')).rejects.toThrow(/use find_place/)
    expect(() => toFilters(data, { bands: ['Very bad'] }, NO_FILTERS)).toThrow(/No band/)
  })
})
