import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Member, StaffApi } from '../api/staff'
import { TeamTab } from './TeamTab'

const member = (
  email: string,
  role: Member['role'],
  status: Member['status'],
  signedIn: string | null = '2026-11-12T01:00:00Z',
) =>
  ({
    user_id: email,
    email,
    role,
    active: status !== 'removed',
    since: '2026-11-12T00:00:00Z',
    status,
    last_sign_in_at: signedIn,
  }) satisfies Member

/** The API, as a stand-in (the real one is tested in apps/api). */
function api(overrides: Partial<StaffApi> = {}) {
  return {
    applications: vi.fn(async () => []),
    members: vi.fn(async () => [
      member('me@example.com', 'administrator', 'active'),
      member('new@example.com', 'reviewer', 'active', null),
      member('gone@example.com', 'reviewer', 'removed'),
    ]),
    change: vi.fn(async () => ({ role: 'reviewer' as const, active: true })),
    ...overrides,
  } as unknown as StaffApi
}

it('lists members by status, with counts that follow the filters', async () => {
  render(<TeamTab api={api()} meEmail="me@example.com" />)
  const list = await screen.findByRole('list')
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent),
  ).toEqual([
    expect.stringContaining('me@example.com'),
    expect.stringContaining('new@example.com'),
    expect.stringContaining('gone@example.com'),
  ])
  expect(screen.getByText('Hasn’t signed in yet')).toBeInTheDocument()
  const status = screen.getByRole('group', { name: 'Status' })
  expect(within(status).getAllByRole('button')).toHaveLength(3)
  expect(within(status).getByRole('button', { name: /Active/ })).toHaveTextContent('2')
  fireEvent.click(within(status).getByRole('button', { name: /Access removed/ }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(screen.getByPlaceholderText('Search by email'), { target: { value: 'zzz' } })
  expect(screen.getByText('No members match these filters.')).toBeInTheDocument()
})

it('never offers actions on your own account', async () => {
  render(<TeamTab api={api()} meEmail="me@example.com" />)
  const mine = (await screen.findByText('me@example.com')).closest('li')!
  expect(within(mine).getByText('You')).toBeInTheDocument()
  expect(within(mine).queryByRole('button')).toBeNull()
})

it('removes someone’s access, and says so', async () => {
  const stub = api()
  render(<TeamTab api={stub} meEmail="me@example.com" />)
  const row = (await screen.findByText('new@example.com')).closest('li')!
  fireEvent.click(within(row).getByRole('button', { name: 'Remove Access' }))
  expect(await screen.findByText('new@example.com can no longer sign in.')).toBeInTheDocument()
  expect(stub.change).toHaveBeenCalledWith('new@example.com', 'reviewer', false)
})
