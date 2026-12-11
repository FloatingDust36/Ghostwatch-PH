import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Member, StaffApi } from '../api/staff'
import { TeamTab } from './TeamTab'

const member = (email: string, role: Member['role'], status: Member['status'], expired = false) =>
  ({
    user_id: email,
    email,
    role,
    active: status !== 'removed',
    since: '2026-11-12T00:00:00Z',
    status,
    invited_at: '2026-11-10T00:00:00Z',
    last_sign_in_at: status === 'invited' ? null : '2026-11-12T01:00:00Z',
    link_expired: expired,
  }) satisfies Member

/** The API, as a stand-in (the real one is tested in apps/api). */
function api(overrides: Partial<StaffApi> = {}) {
  return {
    applications: vi.fn(async () => []),
    members: vi.fn(async () => [
      member('me@example.com', 'administrator', 'active'),
      member('new@example.com', 'reviewer', 'invited'),
      member('old@example.com', 'reviewer', 'invited', true),
      member('gone@example.com', 'reviewer', 'removed'),
    ]),
    invite: vi.fn(async () => ({ user_id: 'x', emailed: true as const })),
    resendInvite: vi.fn(async () => ({ user_id: 'x', emailed: true as const })),
    cancelInvite: vi.fn(async () => ({ cancelled: true })),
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
    expect.stringContaining('new@example.com'),
    expect.stringContaining('old@example.com'),
    expect.stringContaining('me@example.com'),
    expect.stringContaining('gone@example.com'),
  ])
  expect(screen.getByText(/the link has expired/)).toBeInTheDocument()
  const status = screen.getByRole('group', { name: 'Status' })
  expect(within(status).getByRole('button', { name: /Invited/ })).toHaveTextContent('2')
  fireEvent.click(within(status).getByRole('button', { name: /Invited/ }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  fireEvent.change(screen.getByPlaceholderText('Search by email'), { target: { value: 'zzz' } })
  expect(screen.getByText('No members match these filters.')).toBeInTheDocument()
})

it('never offers actions on your own account', async () => {
  render(<TeamTab api={api()} meEmail="me@example.com" />)
  const mine = (await screen.findByText('me@example.com')).closest('li')!
  expect(within(mine).getByText('You')).toBeInTheDocument()
  expect(within(mine).queryByRole('button')).toBeNull()
})

it('sends an invite by email, and says so', async () => {
  const stub = api()
  render(<TeamTab api={stub} meEmail="me@example.com" />)
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' Friend@Example.com ' } })
  fireEvent.click(screen.getByRole('radio', { name: /Administrator/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Send Invite' }))
  expect(await screen.findByText(/Invite sent to/)).toHaveTextContent('friend@example.com')
  expect(stub.invite).toHaveBeenCalledWith('friend@example.com', 'administrator')
})

it('gives the link to pass on when the email could not be sent', async () => {
  const stub = api({
    invite: vi.fn(async () => ({
      user_id: 'x',
      emailed: false as const,
      reason: 'Too many emails were sent in the last hour.',
      invite_link: 'https://example.supabase.co/auth/v1/verify?token=abc',
    })),
  })
  render(<TeamTab api={stub} meEmail="me@example.com" />)
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'friend@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send Invite' }))
  expect(await screen.findByText(/The email couldn’t be sent/)).toBeInTheDocument()
  expect(screen.getByLabelText('Invite link')).toHaveValue(
    'https://example.supabase.co/auth/v1/verify?token=abc',
  )
})

it('asks before cancelling an invite', async () => {
  const stub = api()
  render(<TeamTab api={stub} meEmail="me@example.com" />)
  const row = (await screen.findByText('new@example.com')).closest('li')!
  fireEvent.click(within(row).getByRole('button', { name: 'Cancel Invite' }))
  expect(within(row).getByText('Cancel this invite?')).toBeInTheDocument()
  fireEvent.click(within(row).getByRole('button', { name: 'Keep It' }))
  expect(stub.cancelInvite).not.toHaveBeenCalled()
  fireEvent.click(within(row).getByRole('button', { name: 'Cancel Invite' }))
  fireEvent.click(within(row).getByRole('button', { name: 'Yes, Cancel It' }))
  expect(await screen.findByText(/Invite to new@example.com cancelled/)).toBeInTheDocument()
  expect(stub.cancelInvite).toHaveBeenCalledWith('new@example.com')
})
