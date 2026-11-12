import type { Member, MemberStatus, Role } from '../api/staff'

/** The Team tab's filters (ADR 0037): by status, by role, and words in the email. */
export interface TeamFilter {
  status: MemberStatus | 'all'
  role: Role | 'all'
  query: string
}

export const ALL_MEMBERS: TeamFilter = { status: 'all', role: 'all', query: '' }

const matchesQuery = (m: Member, query: string) =>
  m.email.toLowerCase().includes(query.trim().toLowerCase())

/** The members a filter keeps: newest invites first, then active, then removed, by email. */
export function filterMembers(members: readonly Member[], f: TeamFilter): Member[] {
  const order: Record<MemberStatus, number> = { invited: 0, active: 1, removed: 2 }
  return members
    .filter(
      (m) =>
        (f.status === 'all' || m.status === f.status) &&
        (f.role === 'all' || m.role === f.role) &&
        matchesQuery(m, f.query),
    )
    .sort((a, b) => order[a.status] - order[b.status] || a.email.localeCompare(b.email))
}

/** How many members each option would show, given the other filters (the counts on the chips). */
export function teamCounts(members: readonly Member[], f: TeamFilter) {
  const status = (s: TeamFilter['status']) => filterMembers(members, { ...f, status: s }).length
  const role = (r: TeamFilter['role']) => filterMembers(members, { ...f, role: r }).length
  return {
    status: {
      all: status('all'),
      active: status('active'),
      invited: status('invited'),
      removed: status('removed'),
    },
    role: { all: role('all'), administrator: role('administrator'), reviewer: role('reviewer') },
  }
}
