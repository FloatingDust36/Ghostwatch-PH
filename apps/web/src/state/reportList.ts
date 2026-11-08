import { normalize } from '../map/municipalities'

/** How a list of reports (the staff queue, the public feed) can be ordered. */
export type ReportSort = 'newest' | 'oldest' | 'place' | 'project'

export const SORT_LABELS: Record<ReportSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  place: 'Place, A to Z',
  project: 'Project ID',
}

/** What search and sort look at in one report. */
export interface Listed {
  at: string // ISO date and time
  place: string | null
  project: string | null
  text: string
  kind: string | null // its label ("Not built")
}

/**
 * The reports matching every word typed (in their text, place, project ID, or kind; any case or
 * accent), in the chosen order. Ties, and reports with no place or project, keep date order, the
 * newest first.
 */
export function searchAndSort<T>(
  items: readonly T[],
  read: (item: T) => Listed,
  query: string,
  sort: ReportSort,
): T[] {
  const words = normalize(query).split(' ').filter(Boolean)
  const rows = items.map((item) => ({ item, listed: read(item) }))
  const kept = words.length
    ? rows.filter(({ listed }) => {
        const haystack = normalize(
          [listed.text, listed.place, listed.project, listed.kind].filter(Boolean).join(' '),
        )
        return words.every((word) => haystack.includes(word))
      })
    : rows
  const newestFirst = (a: Listed, b: Listed) => b.at.localeCompare(a.at)
  const byText = (pick: (l: Listed) => string | null) => (a: Listed, b: Listed) => {
    const [x, y] = [pick(a), pick(b)]
    if (!x || !y) return x === y ? newestFirst(a, b) : x ? -1 : 1 // missing last
    return x.localeCompare(y, 'en', { sensitivity: 'base', numeric: true }) || newestFirst(a, b)
  }
  const compare = {
    newest: newestFirst,
    oldest: (a: Listed, b: Listed) => a.at.localeCompare(b.at),
    place: byText((l) => l.place),
    project: byText((l) => l.project),
  }[sort]
  return kept.sort((a, b) => compare(a.listed, b.listed)).map(({ item }) => item)
}
