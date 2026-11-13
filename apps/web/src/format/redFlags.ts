import type { Project, RedFlag, RedFlagCode } from '../data'
import { shortDate } from './timeline'

/** How many kinds of red flag a project has: the bits set in its red_flags. */
export function redFlagKinds(bits: number): number {
  let kinds = 0
  for (let rest = bits >>> 0; rest; rest &= rest - 1) kinds++
  return kinds
}

/** Short names for the red flags, for filter options and chips. */
export const RED_FLAG_LABELS: Record<RedFlagCode, string> = {
  no_components: 'No components on record',
  no_coordinates: 'Components without coordinates',
  far_offshore: 'Coordinates far out at sea',
  province_empty: 'Province left blank',
  region_empty: 'Region left blank',
  location_mismatch: 'Location labels disagree',
  placeholder_date: 'Stand-in date',
  budget_zero: 'Budget recorded as zero',
  completed_before_start: 'Completed before it started',
  awarded_before_advertised: 'Awarded before it was advertised',
}

/** What each red flag checks, in one sentence ("About this map"). */
export const RED_FLAG_CHECKS: Record<RedFlagCode, string> = {
  no_components: 'The record lists no part of the work, so there is nothing to put on the map.',
  no_coordinates: 'A component has no coordinates, so it can’t be pinned.',
  far_offshore:
    'A component’s coordinates are more than 15 km from any barangay, beyond any city’s or municipality’s waters.',
  province_empty: 'A component’s province is left blank.',
  region_empty: 'A component’s region is left blank.',
  location_mismatch:
    'A component’s province or region label names a different place than its coordinates.',
  placeholder_date: 'A date is recorded as 1 January 1900, a stand-in for a missing one.',
  budget_zero: 'The budget is recorded as ₱0.',
  completed_before_start: 'The completion date comes before the start date.',
  awarded_before_advertised: 'The award date comes before the advertisement date.',
}

export interface RedFlagText {
  /** What the record shows, with its numbers: "3 of 12 components are labelled CAPIZ…". */
  title: string
  /** Why it can matter, in plain words. Never says or implies wrongdoing. */
  detail: string
  /** The components it concerns (their positions in the record), if any. */
  components: number[]
}

const DATE_FIELDS: Record<string, string> = {
  advertisementDate: 'advertisement date',
  bidSubmissionDeadline: 'bid deadline',
}

/** "2023-02-02" or "startDate 2023-09-25" → "2 Feb 2023". */
const dateIn = (text: string | null) => {
  const date = text?.match(/\d{4}-\d{2}-\d{2}/)?.[0]
  return date ? shortDate(date) : (text ?? 'an unrecorded date')
}

/** "3 components", or "3 of 12 components" when the record has others. */
function components(count: number, total: number): string {
  const noun = count === 1 ? 'component' : 'components'
  return count === total
    ? count === 1
      ? `Its ${noun}`
      : `All ${count} ${noun}`
    : `${count} of ${total} ${noun}`
}

const verb = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** One kind of red flag (with what it found, for those that differ), in plain words. */
function explain(project: Project, flags: RedFlag[]): RedFlagText {
  const [first] = flags
  const total = project.sites.length
  const parts = flags.map((f) => f.component).filter((c): c is number => c !== null)
  const n = parts.length
  switch (first.code) {
    case 'no_components':
      return {
        title: 'The record lists no components',
        detail:
          'DPWH’s record names no part of the work and no place for it, so the project can’t be put on the map or counted in any area.',
        components: [],
      }
    case 'no_coordinates':
      return {
        title: `${components(n, total)} ${verb(n, 'has', 'have')} no coordinates`,
        detail:
          'Without coordinates a component can’t be pinned. It is counted in the province its record names.',
        components: parts,
      }
    case 'far_offshore': {
      const site = project.sites.find((s) => s.position === parts[0])
      const km = site?.water_m != null ? Math.round(site.water_m / 1000) : null
      const where = site?.province_label ?? site?.region_label
      return {
        title: `${components(n, total)} ${verb(n, 'is', 'are')} pinned ${km !== null ? `${km} km` : 'far'} out at sea`,
        detail: `${verb(n, 'Its', 'Their')} coordinates are more than 15 km from any barangay, beyond any city’s or municipality’s waters. ${where ? `${verb(n, 'It is', 'They are')} counted in ${where}, the place ${verb(n, 'its', 'their')} record names` : 'The record names no place to count them in'}; the pin stays where the coordinates are.`,
        components: parts,
      }
    }
    case 'province_empty':
    case 'region_empty': {
      const level = first.code === 'province_empty' ? 'province' : 'region'
      return {
        title: `${components(n, total)} ${verb(n, 'leaves', 'leave')} the ${level} blank`,
        detail: `The record doesn’t say which ${level} ${verb(n, 'this component is', 'these components are')} in.`,
        components: parts,
      }
    }
    case 'location_mismatch': {
      const level = first.field.includes('region') ? 'region' : 'province'
      return {
        title: `${components(n, total)} ${verb(n, 'is', 'are')} labelled ${first.value}, but ${verb(n, 'its', 'their')} coordinates are in ${first.found}`,
        detail: `The record names one ${level} and the coordinates show another.`,
        components: parts,
      }
    }
    case 'placeholder_date':
      return {
        title: `The ${DATE_FIELDS[first.field] ?? first.field} is recorded as 1 January 1900`,
        detail:
          'That is a stand-in, not a real date, so the real one isn’t on record. The timeline shows it as not recorded.',
        components: [],
      }
    case 'budget_zero':
      return {
        title: 'The budget is recorded as ₱0',
        detail: 'A budget of zero means it wasn’t recorded.',
        components: [],
      }
    case 'completed_before_start':
      return {
        title: `Marked complete on ${dateIn(first.value)}, before work started on ${dateIn(first.found)}`,
        detail: 'Work can’t finish before it starts, so one of the two dates is wrong.',
        components: [],
      }
    case 'awarded_before_advertised':
      return {
        title: `Awarded on ${dateIn(first.value)}, before it was advertised on ${dateIn(first.found)}`,
        detail: 'A contract is advertised before it is awarded, so one of the two dates is wrong.',
        components: [],
      }
  }
}

/**
 * A project's red flags in plain words, one item per kind (and per thing found, for location
 * labels and date fields), in the order the ledger lists them.
 */
export function explainRedFlags(project: Project): RedFlagText[] {
  const groups = new Map<string, RedFlag[]>()
  for (const flag of project.red_flags) {
    const key =
      flag.code === 'location_mismatch'
        ? `${flag.code}|${flag.field}|${flag.value}|${flag.found}`
        : flag.code === 'placeholder_date'
          ? `${flag.code}|${flag.field}`
          : flag.code
    groups.set(key, [...(groups.get(key) ?? []), flag])
  }
  return [...groups.values()].map((flags) => explain(project, flags))
}

export function documentName(code: string): string {
  return (
    {
      contract_agreement: 'contract agreement',
      notice_of_award: 'notice of award',
      notice_to_proceed: 'notice to proceed',
      advertisement: 'advertisement',
    }[code] ?? code.replaceAll('_', ' ')
  )
}
