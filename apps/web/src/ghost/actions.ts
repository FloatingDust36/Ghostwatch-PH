/**
 * Ghost's actions (A18, ADR 0035): what a visitor could do with the map's controls, carried out
 * by the map screen's own handlers. Each returns a short result for the model, saying what was
 * done, so Ghost can tell the visitor.
 */
import type { PublicData } from '../data'
import { summarize, type Area } from '../state/areaSummary'
import { isFiltering, matches, NO_FILTERS, type Filters } from '../state/filters'
import { areaOf, describeFilters, toFilters, ToolError, type GhostFilters } from './tools'

/** The map screen's handlers Ghost may use. */
export interface MapActions {
  /** Fly to a place and focus it, as picking it in the search does. */
  focus(area: Exclude<Area, { kind: 'country' }>): void
  /** Back to the national view: the whole country, flat, north up; any focus and card let go. */
  wholeCountry(): void
  /** Open a project's card; `site` is a site row of the sites table. */
  openProject(index: number, site: number | null): void
  setFilters(filters: Filters): void
  filters(): Filters
  showView(view: 'map' | 'table' | 'reports'): void
  showNotPinned(place: string, projects: number[]): void
  locateMe(): Promise<void>
  openReportForm(contractId: string | null): void
}

export const ACTIONS = [
  'focus_place',
  'open_project',
  'set_filters',
  'clear_filters',
  'show_view',
  'show_whole_country',
  'show_not_pinned',
  'locate_me',
  'open_report_form',
] as const
export type ActionName = (typeof ACTIONS)[number]

export const isAction = (name: string): name is ActionName =>
  (ACTIONS as readonly string[]).includes(name)

type Args = Record<string, unknown>

const text = (args: Args, key: string) => {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) throw new ToolError(`${key} is missing.`)
  return value.trim()
}

/** Carry out one action; the result says what was done (or a ToolError says why not). */
export async function act(
  name: ActionName,
  args: Args,
  data: PublicData,
  map: MapActions,
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'focus_place': {
      const area = await areaOf(data, text(args, 'place'))
      if (area.kind === 'country') {
        map.wholeCountry()
        return { done: 'Showed the whole country' }
      }
      map.focus(area)
      return { done: `Focused ${area.name} on the map` }
    }
    case 'open_project': {
      const id = text(args, 'contract_id').toUpperCase()
      const index = await data.indexOf(id)
      if (index === undefined) throw new ToolError(`No project has the contract ID ${id}.`)
      const sites = data.sites.start[index + 1] - data.sites.start[index]
      const site = typeof args.site === 'number' ? Math.floor(args.site) : null
      if (site !== null && (site < 1 || site > sites)) {
        throw new ToolError(`${id} has ${sites} sites; site ${site} isn't one of them.`)
      }
      map.openProject(index, site === null ? null : data.sites.start[index] + site - 1)
      return { done: `Opened ${id}'s card`, sites }
    }
    case 'set_filters': {
      const filters = toFilters(data, args.filters as GhostFilters | undefined, NO_FILTERS)
      map.setFilters(filters)
      const shown = isFiltering(filters) ? matches(data.projects, data.sites, filters).count : null
      return {
        done: 'Set the filters',
        filters: describeFilters(data, filters),
        projects_shown: shown ?? data.projects.count,
      }
    }
    case 'clear_filters':
      map.setFilters(NO_FILTERS)
      return { done: 'Removed every filter', projects_shown: data.projects.count }
    case 'show_view': {
      const view = text(args, 'view')
      if (view !== 'map' && view !== 'table' && view !== 'reports') {
        throw new ToolError('view must be map, table, or reports.')
      }
      map.showView(view)
      return { done: `Showed the ${view === 'table' ? 'table of projects' : view}` }
    }
    case 'show_whole_country':
      map.wholeCountry()
      return { done: 'Showed the whole country' }
    case 'show_not_pinned': {
      const area = await areaOf(data, text(args, 'place'))
      const f = map.filters()
      const m = isFiltering(f) ? matches(data.projects, data.sites, f) : null
      const { unpinned } = summarize(data.projects, data.sites, area, m)
      map.showNotPinned(area.name, unpinned)
      return {
        done: `Listed the projects in ${area.name} with no map point`,
        count: unpinned.length,
      }
    }
    case 'locate_me':
      try {
        await map.locateMe()
        return { done: 'Went to the visitor’s location' }
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : 'Location isn’t available.')
      }
    case 'open_report_form': {
      const id = typeof args.contract_id === 'string' ? args.contract_id.trim().toUpperCase() : ''
      if (id && (await data.indexOf(id)) === undefined) {
        throw new ToolError(`No project has the contract ID ${id}.`)
      }
      map.openReportForm(id || null)
      return {
        done: id ? `Opened the report form for ${id}` : 'Opened the report form',
        note: 'The visitor writes the report in the form; Ghost never takes it.',
      }
    }
  }
}
