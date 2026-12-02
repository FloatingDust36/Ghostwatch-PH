import type { WorkingItem } from '../api/staff'

/** A change as the API words it: "status: Ongoing → Completed", or just "New to the map". */
export const changeLabel = (change: string) => change.split(': ')[0]

/** The list's filter by when a project was last updated. */
export type Since = 'any' | 'today' | 'week' | 'month'

export const SINCE_CHOICES: { value: Since; label: string }[] = [
  { value: 'any', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
]

const DAY = 24 * 60 * 60 * 1000

/** Whether a project updated at `updatedAt` falls in the chosen period (days are the local ones). */
export function inSince(updatedAt: string, since: Since, now = new Date()): boolean {
  if (since === 'any') return true
  const at = new Date(updatedAt)
  if (since === 'today') return at.toDateString() === now.toDateString()
  return now.getTime() - at.getTime() < (since === 'week' ? 7 : 30) * DAY
}

/** What the changes filter can be: everything, new ones, changed ones, or one changed field. */
export interface ChangeChoice {
  value: string
  label: string
}

/** The choices for the changes filter, from what the list holds now (with how many each has). */
export function changeChoices(projects: WorkingItem[]): ChangeChoice[] {
  let added = 0
  let changed = 0
  const fields = new Map<string, number>()
  for (const p of projects) {
    if (p.comparison === 'new') added++
    if (p.comparison === 'changed') changed++
    const own = new Set(p.comparison === 'new' ? [] : (p.changes ?? []).map(changeLabel))
    for (const field of own) fields.set(field, (fields.get(field) ?? 0) + 1)
  }
  return [
    { value: '', label: 'All changes' },
    ...(added ? [{ value: 'new', label: `New to the map (${added})` }] : []),
    ...(changed ? [{ value: 'changed', label: `Changed (${changed})` }] : []),
    ...[...fields]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([field, n]) => ({ value: `field:${field}`, label: `Changed ${field} (${n})` })),
  ]
}

/** Whether a project matches the chosen change ('' is every project). */
export function matchesChange(p: WorkingItem, value: string): boolean {
  if (value === '') return true
  if (value === 'new') return p.comparison === 'new'
  if (value === 'changed') return p.comparison === 'changed'
  const field = value.slice('field:'.length)
  return p.comparison !== 'new' && (p.changes ?? []).some((c) => changeLabel(c) === field)
}
