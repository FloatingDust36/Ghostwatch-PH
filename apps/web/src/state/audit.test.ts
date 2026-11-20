import { expect, it } from 'vitest'
import type { AuditEntry } from '../api/staff'
import { byDay, dayLabel, describe } from './audit'

const entry = (
  action: string,
  details: Record<string, unknown> = {},
  report_id: number | null = null,
) =>
  ({
    id: 1,
    at: '2026-11-13T01:00:00+08:00',
    action,
    report_id,
    details,
    actor: 'a',
    actor_email: 'admin@example.com',
  }) satisfies AuditEntry

it('says what a team change did, from what the member had before', () => {
  const ana = { email: 'ana@example.com', user_id: 'x' }
  expect(describe(entry('set_staff', { ...ana, role: 'reviewer', active: true, was: null }))).toBe(
    'Invited ana@example.com as Reviewer',
  )
  const was = { role: 'reviewer', active: true }
  expect(describe(entry('set_staff', { ...ana, role: 'reviewer', active: false, was }))).toBe(
    'Removed access for ana@example.com',
  )
  expect(
    describe(
      entry('set_staff', {
        ...ana,
        role: 'reviewer',
        active: true,
        was: { ...was, active: false },
      }),
    ),
  ).toBe('Gave access back to ana@example.com')
  expect(describe(entry('set_staff', { ...ana, role: 'administrator', active: true, was }))).toBe(
    'Made ana@example.com an administrator',
  )
  // Older entries, from before the log kept what came before.
  expect(describe(entry('set_staff', { ...ana, role: 'reviewer', active: false }))).toBe(
    'Set ana@example.com as Reviewer, without access',
  )
})

it('words reports and projects plainly', () => {
  expect(
    describe(
      entry(
        'publish_report',
        { text_edited: true, photos_published: 2, contract_id: '24MC0100' },
        12,
      ),
    ),
  ).toBe('Published report #12 (text edited, 2 photos, linked to 24MC0100)')
  expect(describe(entry('reject_report', { reason: 'duplicate' }, 7))).toBe(
    'Didn’t publish report #7: it repeats a report already sent',
  )
  // As stored: the sentence the reporter was told, a preset's or the reviewer's own.
  expect(describe(entry('reject_report', { reason: 'The photo shows a private house.' }, 8))).toBe(
    'Didn’t publish report #8: the photo shows a private house',
  )
  expect(describe(entry('start_fetch', { fetch_id: 3 }))).toBe(
    'Started a fetch from DPWH (in their browser)',
  )
  expect(describe(entry('queue_runs', { contract_ids: ['A', 'B', 'C', 'D', 'E'] }))).toBe(
    'Started 5 runs for A, B, C, and 2 more',
  )
  expect(
    describe(
      entry('review_flag', { contract_id: 'X', flag_key: 'budget_zero::', status: 'escalated' }),
    ),
  ).toBe('Marked “Budget recorded as zero” on X as escalated')
  expect(describe(entry('something_new'))).toBe('Something new')
})

it('groups entries by day: today, yesterday, then dates', () => {
  const now = new Date('2026-11-13T10:00:00+08:00')
  expect(dayLabel('2026-11-13T00:30:00+08:00', now)).toBe('Today')
  expect(dayLabel('2026-11-12T23:00:00+08:00', now)).toBe('Yesterday')
  const days = byDay(
    [
      { ...entry('sign_in'), at: '2026-11-13T09:00:00+08:00' },
      { ...entry('sign_in'), at: '2026-11-13T08:00:00+08:00' },
      { ...entry('sign_in'), at: '2026-11-10T08:00:00+08:00' },
    ],
    now,
  )
  expect(days.map((d) => [d.label, d.entries.length])).toEqual([
    ['Today', 2],
    [expect.stringContaining('Nov 10'), 1],
  ])
})
