import { describe, expect, it } from 'vitest'
import type { WorkingItem } from '../api/staff'
import { changeChoices, inSince, matchesChange } from './projectFilters'

const item = (contract_id: string, comparison: WorkingItem['comparison'], changes: string[]) =>
  ({
    contract_id,
    comparison,
    changes,
    state: 'ready',
    updated_at: '2026-12-02T01:00:00Z',
  }) as WorkingItem

const list = [
  item('A', 'new', ['New to the map']),
  item('B', 'changed', ['status: Ongoing → Completed', 'progress: 50 → 100']),
  item('C', 'changed', ['location: moved about 31 m']),
  item('D', 'changed', ['status: Ongoing → Completed']),
]

describe('the changes filter', () => {
  it('offers what the list holds, with how many each has', () => {
    expect(changeChoices(list).map((c) => c.label)).toEqual([
      'All changes',
      'New to the map (1)',
      'Changed (3)',
      'Changed status (2)',
      'Changed location (1)',
      'Changed progress (1)',
    ])
  })

  it('matches everything, new ones, changed ones, or one changed field', () => {
    const ids = (value: string) =>
      list.filter((p) => matchesChange(p, value)).map((p) => p.contract_id)
    expect(ids('')).toEqual(['A', 'B', 'C', 'D'])
    expect(ids('new')).toEqual(['A'])
    expect(ids('changed')).toEqual(['B', 'C', 'D'])
    expect(ids('field:status')).toEqual(['B', 'D'])
    expect(ids('field:New to the map')).toEqual([])
  })
})

describe('the updated filter', () => {
  const now = new Date('2026-12-02T12:00:00')
  it('keeps what was updated today, in the last 7 days, or in the last 30', () => {
    expect(inSince('2026-12-02T01:00:00', 'today', now)).toBe(true)
    expect(inSince('2026-12-01T20:00:00', 'today', now)).toBe(false)
    expect(inSince('2026-11-27T12:00:00', 'week', now)).toBe(true)
    expect(inSince('2026-11-20T12:00:00', 'week', now)).toBe(false)
    expect(inSince('2026-11-10T12:00:00', 'month', now)).toBe(true)
    expect(inSince('2026-01-01T00:00:00', 'any', now)).toBe(true)
  })
})
