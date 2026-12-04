import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Summary } from '../state/areaSummary'
import { PlaceCard } from './PlaceCard'

const summary: Summary = {
  projects: 2610,
  flagged: 3,
  contracts: 89.3e9,
  unpinned: [1, 2],
  all: [],
}

it('says the place, its projects, pesos, and what to do', () => {
  const onReport = vi.fn()
  const onSeeProjects = vi.fn()
  const onShowUnpinned = vi.fn()
  render(
    <PlaceCard
      name="Manila City"
      parent="Metro Manila"
      summary={summary}
      filtering={false}
      onShowUnpinned={onShowUnpinned}
      onReport={onReport}
      onSeeProjects={onSeeProjects}
    />,
  )
  const card = screen.getByTestId('area-summary')
  expect(card).toHaveTextContent('Metro Manila')
  expect(screen.getByRole('heading', { name: 'Manila City' })).toBeInTheDocument()
  expect(card).toHaveTextContent('2,610proyektoprojects')
  expect(card).toHaveTextContent('₱89.3B sa kontrata')
  expect(card).toHaveTextContent('3 worth a closer look')
  fireEvent.click(screen.getByRole('button', { name: '2 not pinned' }))
  fireEvent.click(screen.getByRole('button', { name: 'Report What You See Here' }))
  fireEvent.click(screen.getByRole('button', { name: 'See These Projects' }))
  expect([onShowUnpinned, onReport, onSeeProjects].map((f) => f.mock.calls.length)).toEqual([
    1, 1, 1,
  ])
})

it('handles a place with no projects, and the country, which compares with nothing', () => {
  render(
    <PlaceCard
      name="Philippines"
      summary={{ ...summary, projects: 0, unpinned: [] }}
      filtering
      onShowUnpinned={() => {}}
      onReport={() => {}}
      onSeeProjects={() => {}}
    />,
  )
  expect(screen.getByText('No matching projects here.')).toBeInTheDocument()
  expect(screen.queryByText(/usual rate/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'See These Projects' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Report What You See Here' })).toBeInTheDocument()
})
