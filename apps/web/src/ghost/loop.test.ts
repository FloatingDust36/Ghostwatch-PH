import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { GhostMessage, GhostStep } from '../api/ghost'
import type { PublicData } from '../data'
import { normalize } from '../map/municipalities'
import { searchDescriptions } from '../search/search'
import { NO_FILTERS, type Filters } from '../state/filters'
import { hasRealData, realData } from '../test/realData'
import { ACTIONS, type MapActions } from './actions'
import { DATA_TOOLS, details, MAX_ROUNDS, runTurn, type LoopDeps } from './loop'
import type { ToolContext } from './tools'

const CEBU = '0702200000'

it("has exactly the gateway's tools (apps/api ghost.py)", () => {
  const gateway = readFileSync(resolve(process.cwd(), '../api/src/ghostwatch_api/ghost.py'), 'utf8')
  const names = [...gateway.matchAll(/_tool\("([a-z_]+)"/g)].map((m) => m[1])
  expect(new Set(names)).toEqual(new Set([...DATA_TOOLS, ...ACTIONS]))
})

let data: PublicData
let ctx: ToolContext

/** The map, recording what Ghost asked of it. */
function recordingMap() {
  const done: string[] = []
  let filters: Filters = NO_FILTERS
  const map: MapActions = {
    focus: (area) => done.push(`focus ${area.kind} ${area.name}`),
    wholeCountry: () => done.push('country'),
    openProject: (index) => done.push(`open ${index}`),
    setFilters: (f) => {
      filters = f
      done.push('filters')
    },
    filters: () => filters,
    showView: (v) => done.push(`view ${v}`),
    showNotPinned: (place) => done.push(`not pinned ${place}`),
    locateMe: async () => {
      done.push('locate')
    },
    openReportForm: (id) => done.push(`report ${id}`),
  }
  return { map, done }
}

/** The gateway, as a stand-in: answers each step from a script, and keeps what it was sent. */
function scripted(...answers: GhostStep[]) {
  const sent: GhostMessage[][] = []
  return {
    sent,
    step: async (messages: GhostMessage[]) => {
      sent.push(structuredClone(messages))
      const next = answers.shift()
      if (!next) throw new Error('no more scripted steps')
      return next
    },
  }
}

const tools = (...calls: [string, Record<string, unknown>][]): GhostStep => ({
  type: 'tools',
  calls: calls.map(([name, args], k) => ({ id: `c${k}`, name, arguments: args })),
  model: 'test',
})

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
    processingReports: () => Promise.reject(new Error('offline')),
    publishedCount: () => Promise.reject(new Error('offline')),
    trackReport: async () => null,
  }
})

describe.skipIf(!hasRealData)("Ghost's loop, on the real data", () => {
  it('flies to a place it lists or counts, even when the model never asks to focus it', async () => {
    const { map, done } = recordingMap()
    const gateway = scripted(
      tools(['list_projects', { place: CEBU }], ['area_summary', { place: CEBU }]),
      { type: 'reply', text: 'Here they are.', model: 'test' },
    )
    const deps: LoopDeps = { step: gateway.step, view: () => ({}), ctx: () => ctx, map: () => map }
    await runTurn([], 'What are the projects in Cebu?', deps)
    expect(done).toEqual(['focus province Cebu']) // once, not once per lookup
  })

  it('leaves the map alone when the lookup is about the whole country', async () => {
    const { map, done } = recordingMap()
    const gateway = scripted(tools(['area_summary', { place: 'PH' }]), {
      type: 'reply',
      text: 'The country.',
      model: 'test',
    })
    const deps: LoopDeps = { step: gateway.step, view: () => ({}), ctx: () => ctx, map: () => map }
    await runTurn([], 'How many projects are there?', deps)
    expect(done).toEqual([])
  })

  it('looks a place up, counts it, focuses it, and replies', async () => {
    const { map, done } = recordingMap()
    const gateway = scripted(
      tools(['find_place', { name: 'Cebu' }]),
      tools(['area_summary', { place: CEBU }], ['focus_place', { place: CEBU }]),
      { type: 'reply', text: 'Here is Cebu.', model: 'test' },
    )
    const seen: string[] = []
    const deps: LoopDeps = {
      step: gateway.step,
      view: () => ({ view: 'map' }),
      ctx: () => ctx,
      map: () => map,
      onStep: (s) => seen.push(s.label),
    }
    const { messages, turn } = await runTurn([], 'What are the projects in Cebu?', deps)

    expect(turn.reply).toBe('Here is Cebu.')
    expect(seen).toEqual([
      'Looked up “Cebu”',
      'Counted the projects in Cebu',
      'Focused Cebu on the map',
    ])
    expect(done).toEqual(['focus province Cebu'])
    // The gateway saw each tool's result as the answer to its call.
    const last = gateway.sent[2]
    expect(last.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'tool',
    ])
    expect(JSON.parse(last[4].content!)).toMatchObject({ place: 'Cebu', code: CEBU })
    expect(messages.at(-1)).toEqual({ role: 'assistant', content: 'Here is Cebu.' })
  })

  it("passes a failed tool's reason back to the model, which can try again", async () => {
    const { map } = recordingMap()
    const gateway = scripted(tools(['open_project', { contract_id: 'ZZ999999' }]), {
      type: 'reply',
      text: 'No such project.',
      model: 'test',
    })
    const { turn } = await runTurn([], 'Open ZZ999999', {
      step: gateway.step,
      view: () => ({}),
      ctx: () => ctx,
      map: () => map,
    })
    expect(turn.steps[0]).toMatchObject({ ok: false })
    expect(JSON.parse(gateway.sent[1].at(-1)!.content!)).toEqual({
      error: 'No project has the contract ID ZZ999999.',
    })
  })

  it('stops after the most rounds a turn may take', async () => {
    const { map } = recordingMap()
    const forever = Array.from({ length: MAX_ROUNDS + 1 }, () =>
      tools(['explain', { topic: 'bands' }]),
    )
    const { turn } = await runTurn([], 'Explain', {
      step: scripted(...forever).step,
      view: () => ({}),
      ctx: () => ctx,
      map: () => map,
    })
    expect(turn.steps).toHaveLength(MAX_ROUNDS + 1)
    expect(turn.reply).toMatch(/couldn’t finish/)
  })
})

describe('what an opened step shows', () => {
  const call = (name: string, args: Record<string, unknown> = {}) => ({
    id: 'c',
    name,
    arguments: args,
  })

  it('says what was found in plain lines, never the raw data', () => {
    expect(
      details(call('find_place', { name: 'Cebu' }), {
        places: [{ code: '0702200000', name: 'Cebu', level: 'province', in: 'Central Visayas' }],
      }),
    ).toEqual(['Cebu: province, in Central Visayas'])
    expect(
      details(call('area_summary'), {
        projects: 1276,
        pesos_text: '₱18.2B',
        bands: { 'Nothing unusual': 0, 'Worth a closer look': 1276 },
      }),
    ).toEqual([
      '1,276 projects, ₱18.2B in contracts',
      'Nothing unusual: 0',
      'Worth a closer look: 1,276',
    ])
    expect(
      details(call('set_filters'), {
        done: 'Set the filters',
        filters: { bands: ['Worth a closer look'], kinds: [], red_flags: [], regions: [] },
        projects_shown: 38892,
      }),
    ).toEqual(['bands: Worth a closer look', '38,892 projects shown'])
    expect(details(call('find_place', { name: 'Atlantis' }), { places: [] })).toEqual([
      'No place called “Atlantis”',
    ])
  })
})
