import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { AuditEntry, StaffApi } from '../api/staff'
import { AuditTab } from './AuditTab'

const entry = (id: number, at: string, action = 'publish_project'): AuditEntry => ({
  id,
  at,
  action,
  report_id: null,
  details: { contract_id: `P${id}` },
  actor: 'me',
  actor_email: 'me@example.com',
})

/** The API, as a stand-in: a full first page, then one older entry. */
function api() {
  const first = Array.from({ length: 60 }, (_, i) =>
    entry(100 - i, new Date(Date.now() - i * 60_000).toISOString()),
  )
  const audit = vi.fn(async (q: { before?: number; limit: number }) =>
    q.before ? [entry(1, '2026-11-01T09:00:00+08:00')] : first.slice(0, q.limit),
  )
  const members = vi.fn(async () => [
    {
      user_id: 'me',
      email: 'me@example.com',
      role: 'administrator',
      active: true,
      since: '',
      status: 'active',
      invited_at: null,
      last_sign_in_at: null,
      link_expired: false,
    },
  ])
  return { audit, members } as unknown as StaffApi & { audit: typeof audit }
}

it('fits the first page to the window, groups by day, and shows older entries on request', async () => {
  const stub = api()
  render(<AuditTab api={stub} meEmail="me@example.com" />)
  const log = await screen.findByRole('region', { name: 'Audit log entries' })
  await within(log).findByText('Published project P100')
  const { limit } = stub.audit.mock.calls[0]![0]
  expect(limit).toBeGreaterThanOrEqual(10)
  expect(stub.audit.mock.calls[0]![0]).toMatchObject({ kind: 'everything' })
  expect(within(log).getByText('Today')).toBeInTheDocument()

  fireEvent.click(within(log).getByRole('button', { name: 'Show older' }))
  expect(await within(log).findByText('Published project P1')).toBeInTheDocument()
  expect(stub.audit).toHaveBeenLastCalledWith(
    expect.objectContaining({ before: 100 - limit + 1, limit }),
  )
  expect(within(log).getByText('That’s the start of the log.')).toBeInTheDocument()
})

it('filters by kind, who, and dates, and clears them', async () => {
  const stub = api()
  render(<AuditTab api={stub} meEmail="me@example.com" />)
  await screen.findByText('Published project P100')
  fireEvent.click(screen.getByRole('button', { name: 'Sign-ins' }))
  expect(stub.audit).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'sign_ins' }))
  await screen.findByRole('option', { name: 'me@example.com (you)' })
  fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'me' } })
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } })
  expect(stub.audit).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'sign_ins', who: 'me', from: '2026-11-01' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(stub.audit).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'everything', who: null, from: '', to: '' }),
  )
})
