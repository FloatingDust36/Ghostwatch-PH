import type { Project } from '../data'

export interface TimelineEvent {
  label: string
  date: string | null // YYYY-MM-DD, or null when not recorded
  /** Days since the previous recorded event (null for the first, or when this one is missing). */
  gapDays: number | null
}

const DAY = 86_400_000
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)

/** A project's milestones in order, with the days between them. Missing dates stay in place. */
export function timeline(project: Project): TimelineEvent[] {
  const finished = project.status === 'Completed'
  const steps: [string, string | null][] = [
    ['Advertised', project.advertisement_date],
    ['Bids due', project.bid_submission_deadline],
    ['Awarded', project.date_of_award],
    ['Contract took effect', project.contract_effectivity_date],
    ['Work started', project.start_date],
    [finished ? 'Completed' : 'Planned completion', project.completion_date],
    ['Contract end', project.expiry_date],
  ]
  let previous: string | null = null
  return steps.map(([label, date]) => {
    const gapDays = date && previous ? days(previous, date) : null
    if (date) previous = date
    return { label, date, gapDays }
  })
}

/** "Jul 11, 2016": the Philippine way to write a date, and unambiguous, unlike 07/11/2016. */
export function shortDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-PH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** "+23 days", "+1 day", "+1 year, 2 months": the gap before an event. */
export function gapText(gapDays: number): string {
  if (gapDays < 60) return `+${gapDays} ${gapDays === 1 ? 'day' : 'days'}`
  const months = Math.round(gapDays / 30.44)
  if (months < 12) return `+${months} months`
  const years = Math.floor(months / 12)
  const rest = months % 12
  const yearText = `${years} ${years === 1 ? 'year' : 'years'}`
  return rest ? `+${yearText}, ${rest} ${rest === 1 ? 'month' : 'months'}` : `+${yearText}`
}

/**
 * Spacing between two events on screen, so the drawing is to scale but still fits a card: a
 * square-root scale between a minimum and a maximum (in pixels).
 */
export function gapHeight(gapDays: number | null, min = 10, max = 64): number {
  if (gapDays === null || gapDays <= 0) return min
  return Math.min(max, min + Math.sqrt(gapDays) * 3)
}
