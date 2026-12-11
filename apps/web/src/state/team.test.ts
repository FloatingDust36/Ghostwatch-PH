import { describe, expect, it } from 'vitest'
import type { Member } from '../api/staff'
import { ALL_MEMBERS, filterMembers, teamCounts } from './team'

const member = (email: string, role: Member['role'], status: Member['status']): Member => ({
  user_id: email,
  email,
  role,
  active: status !== 'removed',
  since: '2026-11-12T00:00:00Z',
  status,
  last_sign_in_at: '2026-11-12T01:00:00Z',
})

const TEAM = [
  member('ana@example.com', 'administrator', 'active'),
  member('ben@example.com', 'reviewer', 'removed'),
  member('cora@example.com', 'reviewer', 'active'),
  member('dino@example.com', 'reviewer', 'removed'),
]

describe('the Team tab filters', () => {
  it('lists active members first, then removed ones, each by email', () => {
    expect(filterMembers(TEAM, ALL_MEMBERS).map((m) => m.email)).toEqual([
      'ana@example.com',
      'cora@example.com',
      'ben@example.com',
      'dino@example.com',
    ])
  })

  it('filters by status, role, and words in the email together', () => {
    const f = { status: 'active', role: 'reviewer', query: '' } as const
    expect(filterMembers(TEAM, f).map((m) => m.email)).toEqual(['cora@example.com'])
    expect(filterMembers(TEAM, { ...ALL_MEMBERS, query: '  BEN ' })).toHaveLength(1)
  })

  it('counts what each choice would show, given the other filters', () => {
    expect(teamCounts(TEAM, ALL_MEMBERS)).toEqual({
      status: { all: 4, active: 2, removed: 2 },
      role: { all: 4, administrator: 1, reviewer: 3 },
    })
    expect(teamCounts(TEAM, { ...ALL_MEMBERS, role: 'reviewer' }).status).toEqual({
      all: 3,
      active: 1,
      removed: 2,
    })
  })
})
