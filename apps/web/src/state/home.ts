import type { PublicData } from '../data'

/**
 * What the home page's placards say (ADR 0039), counted from the same data the map uses, so they
 * follow every new snapshot and every published project.
 */
export interface HomeFacts {
  projects: number
  /** Projects with at least one red flag. */
  flagged: number
  /** Projects marked completed whose record gives no location (no components, or none with
   * coordinates), and their awarded pesos. */
  completedNoLocation: { count: number; pesos: number }
  /** The flood-control ones among them. */
  floodNoLocation: { count: number; pesos: number }
}

export function homeFacts({
  projects,
  manifest,
}: Pick<PublicData, 'projects' | 'manifest'>): HomeFacts {
  const { lookups } = manifest
  const bit = (code: string) => {
    const k = lookups.red_flags.indexOf(code as (typeof lookups.red_flags)[number])
    return k < 0 ? 0 : 1 << k
  }
  const noLocation = bit('no_components') | bit('no_coordinates')
  const completed = lookups.statuses.indexOf('Completed')
  const flood = lookups.category_groups.indexOf('Flood Control and Drainage')
  const facts: HomeFacts = {
    projects: projects.count,
    flagged: 0,
    completedNoLocation: { count: 0, pesos: 0 },
    floodNoLocation: { count: 0, pesos: 0 },
  }
  for (let i = 0; i < projects.count; i++) {
    const flags = projects.redFlags[i]!
    if (flags) facts.flagged++
    if (!(flags & noLocation) || projects.status[i] !== completed) continue
    const award = projects.award[i]!
    const pesos = Number.isNaN(award) ? 0 : award
    facts.completedNoLocation.count++
    facts.completedNoLocation.pesos += pesos
    if (projects.categoryGroup[i] === flood) {
      facts.floodNoLocation.count++
      facts.floodNoLocation.pesos += pesos
    }
  }
  return facts
}

const oneDecimal = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 })

/** "₱58.6 bilyon" (Filipino) or "₱58.6 billion": pesos in billions, for a placard. */
export function pesoBillions(amount: number, language: 'fil' | 'en'): string {
  return `₱${oneDecimal.format(amount / 1e9)} ${language === 'fil' ? 'bilyon' : 'billion'}`
}

/** The real record the home page lights (ADR 0039): a completed flood-control project whose
 * record gives no location. */
export const LIT_RECORD = '17O00008'
