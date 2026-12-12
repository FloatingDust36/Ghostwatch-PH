import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { StaffApi, WorkingProject } from '../api/staff'
import { StepsDrawer } from './StepsDrawer'

const project = (state: string) =>
  ({
    contract_id: '21MD0026',
    state,
    run: { steps: [], started_at: null },
  }) as unknown as WorkingProject
const idle = { doing: null, contractId: null, problem: null }

function drawer(states: string[]) {
  const states_ = [...states]
  const api = {
    project: vi.fn(() =>
      Promise.resolve(project(states_.length > 1 ? states_.shift()! : states_[0])),
    ),
  } as unknown as StaffApi
  const onClose = vi.fn()
  render(
    <StepsDrawer
      api={api}
      contractId="21MD0026"
      runner={idle}
      onClose={onClose}
      onRunAgain={() => {}}
    />,
  )
  return onClose
}

describe('the steps drawer', () => {
  it('shows the step being worked on inside its stage, before it finishes', async () => {
    const api = {
      project: vi.fn(() => Promise.resolve(project('running'))),
    } as unknown as StaffApi
    render(
      <StepsDrawer
        api={api}
        contractId="21MD0026"
        runner={{
          doing: 'reading the contract agreement, page 2 (2 of 4)',
          contractId: '21MD0026',
          problem: null,
        }}
        onClose={() => {}}
        onRunAgain={() => {}}
      />,
    )
    const stage = (await screen.findByRole('heading', { name: /Documents/ })).closest('section')!
    expect(stage).toHaveTextContent('Now')
    expect(stage).toHaveTextContent('Reading the contract agreement, page 2 (2 of 4)…')
  })

  it('closes by itself once the draft it watched being made is ready', async () => {
    const onClose = drawer(['running', 'draft'])
    await screen.findByText('Waiting its turn: another project is being processed.')
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 4000 })
  })

  it('stays open on a draft that was already made', async () => {
    const onClose = drawer(['draft'])
    await screen.findByText('Done: its draft is ready to review.')
    await new Promise((resolve) => setTimeout(resolve, 1800))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Review the draft/ })).toBeNull()
  })
})
