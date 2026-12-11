import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Application, StaffApi } from '../api/staff'
import { Applications } from './Applications'

const application = (name: string, status: Application['status'] = 'received'): Application => ({
  id: name.length,
  name,
  email: `${name.split(' ')[0]!.toLowerCase()}@example.com`,
  place: 'Malolos City, Bulacan',
  reason: 'I want to check the flood works near us.',
  status,
  decline_reason: status === 'declined' ? 'We aren’t adding more watchers right now.' : null,
  created_at: '2026-12-11T02:00:00Z',
  decided_at: status === 'received' ? null : '2026-12-11T03:00:00Z',
})

function api(overrides: Partial<StaffApi> = {}) {
  return {
    applications: vi.fn(async () => [
      application('Maria Santos'),
      application('Pedro Reyes', 'declined'),
    ]),
    approveApplication: vi.fn(async () => ({ user_id: 'x', emailed: true as const })),
    declineApplication: vi.fn(async () => ({ status: 'declined' })),
    ...overrides,
  } as unknown as StaffApi
}

it('shows who is waiting, and the decided ones only when asked', async () => {
  render(<Applications api={api()} onApproved={() => {}} />)
  const list = await screen.findByRole('list', { name: 'Waiting applications' })
  expect(list).toHaveTextContent('Maria Santos')
  expect(list).toHaveTextContent('Malolos City, Bulacan')
  expect(screen.queryByText('Pedro Reyes')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show Decided (1)' }))
  expect(screen.getByRole('list', { name: 'Decided applications' })).toHaveTextContent(
    'We aren’t adding more watchers right now.',
  )
})

it('approves only after asking, and says the invite went', async () => {
  const stub = api()
  const onApproved = vi.fn()
  render(<Applications api={stub} onApproved={onApproved} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(stub.approveApplication).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Yes, Approve' }))
  expect(await screen.findByText(/the invite was sent to maria@example.com/)).toBeInTheDocument()
  expect(onApproved).toHaveBeenCalled()
})

it('declines with a reason the applicant will read', async () => {
  const stub = api()
  render(<Applications api={stub} onApproved={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Decline' }))
  fireEvent.change(screen.getByLabelText('Why? They will read this.'), {
    target: { value: 'own' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Decline Application' }))
  expect(screen.getByRole('alert')).toHaveTextContent('at least 10 characters')
  fireEvent.change(screen.getByLabelText('Your reason'), {
    target: { value: 'Please apply again later.' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Decline Application' }))
  expect(await screen.findByText(/will see why when they check their code/)).toBeInTheDocument()
  expect(stub.declineApplication).toHaveBeenCalledWith(
    expect.any(Number),
    'own',
    'Please apply again later.',
  )
})
