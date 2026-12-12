/**
 * Ghost's loop (A18, ADR 0035), run by the visitor's page: send the conversation to the gateway,
 * carry out the tools it asks for with the map's own code, send their results back, and repeat
 * until Ghost replies (at most MAX_ROUNDS rounds; the gateway enforces it too).
 */
import type { GhostCall, GhostMessage, GhostStep } from '../api/ghost'
import { act, isAction, type MapActions } from './actions'
import {
  areaOf,
  areaSummary,
  explain,
  findPlace,
  getProject,
  listProjects,
  searchProjects,
  ToolError,
  trackReportStatus,
  type GhostFilters,
  type Topic,
  type ToolContext,
} from './tools'

export const MAX_ROUNDS = 6
const MAX_RESULT = 6000 // characters of one tool's result sent back (the gateway's limit)

export const DATA_TOOLS = [
  'find_place',
  'area_summary',
  'list_projects',
  'search_projects',
  'get_project',
  'explain',
  'track_report',
] as const

/** What Ghost did in a turn, in words for the visitor ("Looked up “Cebu”"). */
export interface GhostStepTaken {
  tool: string
  label: string
  ok: boolean
  /** What it found, in a few plain lines (shown when the step is opened). */
  details?: string[]
  /** How long it took (ms). */
  ms?: number
  /** The projects a listing or search found, for the panel to show as rows (A22). */
  projects?: ListedProject[]
  /** Above those rows, by code: how many are shown of how many ('Showing 5 of 9,057 …'). */
  projectsNote?: string
}

/** One project in a list the panel shows: what the tool returned, in the words it returned. */
export interface ListedProject {
  contract_id: string
  title: string
  where: string
  band: string
  contract_text: string
}

export interface Turn {
  question: string
  steps: GhostStepTaken[]
  reply: string
}

type Args = Record<string, unknown>
const str = (args: Args, key: string) =>
  typeof args[key] === 'string' ? (args[key] as string) : ''
const opt = (args: Args, key: string) =>
  typeof args[key] === 'string' ? (args[key] as string) : undefined

/** Fly to the place a lookup was about, as picking it in the search does, so the map shows what
 *  Ghost is describing even when the model forgot to ask for it. The whole country is left be. */
async function focusAsked(ctx: ToolContext, map: MapActions, place: string | undefined) {
  if (!place) return
  const area = await areaOf(ctx.data, place)
  if (area.kind !== 'country') map.focus(area)
}

/** Run one tool: a data tool with the map's data, or an action on the map. */
export async function runTool(
  call: GhostCall,
  ctx: ToolContext,
  map: MapActions,
): Promise<Record<string, unknown>> {
  const a = call.arguments ?? {}
  switch (call.name) {
    case 'find_place':
      return findPlace(ctx.data, str(a, 'name'))
    case 'area_summary': {
      const result = await areaSummary(ctx, opt(a, 'place'), a.filters as GhostFilters | undefined)
      await focusAsked(ctx, map, opt(a, 'place'))
      return result
    }
    case 'list_projects': {
      const result = await listProjects(
        ctx,
        opt(a, 'place'),
        a.filters as GhostFilters | undefined,
        a.sort === 'largest_contract' ? 'largest_contract' : 'most_red_flags',
        typeof a.limit === 'number' ? a.limit : 5,
      )
      await focusAsked(ctx, map, opt(a, 'place'))
      return result
    }
    case 'search_projects':
      return searchProjects(ctx, str(a, 'words'), opt(a, 'place'))
    case 'get_project':
      return getProject(ctx, str(a, 'contract_id'))
    case 'explain':
      return explain(ctx.data, str(a, 'topic') as Topic, opt(a, 'red_flag'))
    case 'track_report':
      return trackReportStatus(ctx, str(a, 'code'))
  }
  if (isAction(call.name)) return act(call.name, a, ctx.data, map)
  throw new ToolError(`No tool named ${call.name}.`)
}

/** The visitor-facing words for a step Ghost took. */
export function label(call: GhostCall, result: Record<string, unknown> | null, error?: string) {
  const a = call.arguments ?? {}
  if (error) return `Couldn’t do that: ${error}`
  switch (call.name) {
    case 'find_place':
      return `Looked up “${str(a, 'name')}”`
    case 'area_summary':
      return `Counted the projects in ${String(result?.place ?? 'the area')}`
    case 'list_projects':
      return `Listed projects in ${String(result?.place ?? 'the area')}`
    case 'search_projects':
      return `Searched the descriptions for “${str(a, 'words')}”`
    case 'get_project':
      return `Read ${String(result?.contract_id ?? 'the project')}’s record`
    case 'explain':
      return 'Read the site’s explanation'
    case 'track_report':
      return 'Checked a tracking code'
  }
  return String(result?.done ?? call.name)
}

const n = (value: unknown) =>
  typeof value === 'number' ? value.toLocaleString('en-PH') : String(value ?? '')

type Row = { contract_id?: string; description?: string; band?: string; contract_text?: string }
const projectLines = (rows: unknown) =>
  (Array.isArray(rows) ? (rows as Row[]) : [])
    .slice(0, 5)
    .map((r) => `${r.contract_id}: ${r.description ?? ''}${r.band ? ` (${r.band})` : ''}`)

/** What a step found, in a few plain lines for the visitor to open (never the raw data). */
export function details(call: GhostCall, result: Record<string, unknown> | null): string[] {
  const a = call.arguments ?? {}
  if (!result) return []
  switch (call.name) {
    case 'find_place': {
      const places = (result.places as { name: string; level: string; in?: string }[]) ?? []
      return places.length
        ? places.slice(0, 5).map((p) => `${p.name}: ${p.level}${p.in ? `, in ${p.in}` : ''}`)
        : [`No place called “${str(a, 'name')}”`]
    }
    case 'area_summary': {
      const bands = (result.bands as Record<string, number>) ?? {}
      return [
        `${n(result.projects)} projects, ${String(result.pesos_text ?? '')} in contracts`,
        ...Object.entries(bands).map(([band, count]) => `${band}: ${n(count)}`),
      ]
    }
    case 'list_projects':
      return [`${n(result.total)} in all; the first shown:`, ...projectLines(result.projects)]
    case 'search_projects':
      return [`${n(result.found)} found; the first shown:`, ...projectLines(result.projects)]
    case 'get_project':
      return [
        String(result.description ?? ''),
        `${String(result.status ?? '')} · ${String(result.contract_text ?? '')}`,
      ].filter((line) => line.trim() && line !== ' · ')
    case 'track_report':
      return result.status ? [`Status: ${String(result.status)}`] : []
  }
  const lines: string[] = []
  const filters = result.filters as Record<string, string[]> | undefined
  if (filters) {
    for (const [what, values] of Object.entries(filters)) {
      if (values.length) lines.push(`${what.replace('_', ' ')}: ${values.join(', ')}`)
    }
  }
  if (typeof result.projects_shown === 'number') {
    lines.push(`${n(result.projects_shown)} projects shown`)
  }
  return lines
}

/** The line over the rows: how many are shown, of how many, and in what order. */
function projectsNote(call: GhostCall, result: Record<string, unknown>): string | undefined {
  const shown = Array.isArray(result.projects) ? result.projects.length : 0
  if (!shown) return undefined
  if (call.name === 'list_projects') {
    const order =
      result.sorted_by === 'largest_contract' ? 'largest contracts first' : 'most red flags first'
    return `Showing ${n(shown)} of ${n(result.total)} projects in ${String(result.place ?? 'the area')}, ${order}`
  }
  if (call.name === 'search_projects') {
    return `Showing ${n(shown)} of ${n(result.found)} projects matching “${String(result.words ?? '')}”`
  }
  return undefined
}

/** The projects of a listing or a search, as rows for the panel. */
function listedProjects(
  call: GhostCall,
  result: Record<string, unknown>,
): ListedProject[] | undefined {
  if (call.name !== 'list_projects' && call.name !== 'search_projects') return undefined
  const rows = Array.isArray(result.projects) ? (result.projects as Record<string, unknown>[]) : []
  const listed = rows.flatMap((row) =>
    typeof row.contract_id === 'string'
      ? [
          {
            contract_id: row.contract_id,
            title: String(row.description ?? ''),
            where: String(row.where ?? ''),
            band: String(row.band ?? ''),
            contract_text: String(row.contract_text ?? ''),
          },
        ]
      : [],
  )
  return listed.length ? listed : undefined
}

export interface LoopDeps {
  step(messages: GhostMessage[], view: Record<string, unknown>): Promise<GhostStep>
  /** The map's view now, sent with each step (it changes as Ghost acts). */
  view(): Record<string, unknown>
  ctx(): ToolContext
  map(): MapActions
  /** Each step as it is taken, for the screen. */
  onStep?(step: GhostStepTaken): void
}

/**
 * One turn: the visitor's question, the tool rounds, and Ghost's reply. Returns the whole
 * conversation (to keep for the next turn) and the turn. Throws GhostError when the gateway
 * can't answer (busy, limits); the conversation then stays as it was.
 */
export async function runTurn(
  history: GhostMessage[],
  question: string,
  deps: LoopDeps,
): Promise<{ messages: GhostMessage[]; turn: Turn }> {
  const messages: GhostMessage[] = [...history, { role: 'user', content: question }]
  const steps: GhostStepTaken[] = []
  // A lookup flies to its place by itself; the model's own focus_place on the same place right
  // after it must not fly there a second time.
  let lastFocus = ''
  const mapOnce = (): MapActions => {
    const map = deps.map()
    return {
      ...map,
      focus: (area) => {
        const key = JSON.stringify(area)
        if (key === lastFocus) return
        lastFocus = key
        map.focus(area)
      },
      wholeCountry: () => {
        lastFocus = ''
        map.wholeCountry()
      },
    }
  }
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const answer = await deps.step(messages, deps.view())
    if (answer.type === 'reply') {
      messages.push({ role: 'assistant', content: answer.text })
      return { messages, turn: { question, steps, reply: answer.text } }
    }
    messages.push({ role: 'assistant', content: null, tool_calls: answer.calls })
    for (const call of answer.calls) {
      let content: string
      let taken: GhostStepTaken
      const started = performance.now()
      try {
        const result = await runTool(call, deps.ctx(), mapOnce())
        content = JSON.stringify(result).slice(0, MAX_RESULT)
        taken = {
          tool: call.name,
          label: label(call, result),
          ok: true,
          details: details(call, result),
          projects: listedProjects(call, result),
          projectsNote: projectsNote(call, result),
          ms: Math.round(performance.now() - started),
        }
      } catch (error) {
        // A tool that fails tells the model why, so it can try another way.
        const reason = error instanceof Error ? error.message : 'It didn’t work.'
        content = JSON.stringify({ error: reason })
        taken = { tool: call.name, label: label(call, null, reason), ok: false }
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content })
      steps.push(taken)
      deps.onStep?.(taken)
    }
  }
  // The gateway answers after MAX_ROUNDS; this only guards against a misbehaving one.
  const reply = 'I couldn’t finish looking that up. Please ask again, more simply.'
  messages.push({ role: 'assistant', content: reply })
  return { messages, turn: { question, steps, reply } }
}
