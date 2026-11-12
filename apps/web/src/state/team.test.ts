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
  invited_at: '2026-11-12T00:00:00Z',
  last_sign_in_at: status === 'invited' ? null : '2026-11-12T01:00:00Z',
  link_expired: false,
})

const TEAM = [
  member('ana@example.com', 'administrator', 'active'),
  member('ben@example.com', 'reviewer', 'invited'),
  member('cora@example.com', 'reviewer', 'active'),
  member('dino@example.com', 'reviewer', 'removed'),
]

describe('the Team tab filters', () => {
  it('lists invites first, then active members, then removed ones', () => {
    expect(filterMembers(TEAM, ALL_MEMBERS).map((m) => m.email)).toEqual([
      'ben@example.com',
      'ana@example.com',
      'cora@example.com',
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
      status: { all: 4, active: 2, invited: 1, removed: 1 },
      role: { all: 4, administrator: 1, reviewer: 3 },
    })
    expect(teamCounts(TEAM, { ...ALL_MEMBERS, role: 'reviewer' }).status).toEqual({
      all: 3,
      active: 1,
      invited: 1,
      removed: 1,
    })
  })
})
