import { describe, expect, it } from 'vitest'
import { searchAndSort, type Listed } from './reportList'

// Reports as citizens might write them, about real places and projects.
const REPORTS: (Listed & { id: number })[] = [
  {
    id: 1,
    at: '2026-11-02T08:00:00Z',
    place: 'Brgy. New Alimodian, Matalam, Cotabato',
    project: '24MC0100',
    text: 'The rainwater collector is not at the barangay hall.',
    kind: 'Not built',
  },
  {
    id: 2,
    at: '2026-11-05T09:30:00Z',
    place: 'Las Piñas City, Metro Manila',
    project: null,
    text: 'Drainage works stopped halfway; the road is dug up.',
    kind: 'Unfinished',
  },
  {
    id: 3,
    at: '2026-11-04T12:00:00Z',
    place: null,
    project: '22FC0015',
    text: 'The barracks look finished but the roof already leaks.',
    kind: 'Poor quality',
  },
]
const ids = (query: string, sort: Parameters<typeof searchAndSort>[3]) =>
  searchAndSort(REPORTS, (r) => r, query, sort).map((r) => r.id)

describe('searchAndSort', () => {
  it('sorts by date either way, and by place or project with missing ones last', () => {
    expect(ids('', 'newest')).toEqual([2, 3, 1])
    expect(ids('', 'oldest')).toEqual([1, 3, 2])
    expect(ids('', 'place')).toEqual([1, 2, 3])
    expect(ids('', 'project')).toEqual([3, 1, 2])
  })

  it('finds every word typed, in any field, ignoring case and accents', () => {
    expect(ids('las pinas', 'newest')).toEqual([2])
    expect(ids('24mc0100', 'newest')).toEqual([1])
    expect(ids('barangay hall', 'newest')).toEqual([1])
    expect(ids('poor', 'newest')).toEqual([3])
    expect(ids('roof drainage', 'newest')).toEqual([])
  })
})
