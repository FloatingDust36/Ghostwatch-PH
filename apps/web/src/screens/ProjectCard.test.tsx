import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Project } from '../data'
import { ProjectCard } from './ProjectCard'

const project = {
  contract_id: 'MOCK-061526',
  description: 'CONSTRUCTION OF SEAWALL, BRGY. LELING, HAGONOY, DAVAO DEL SUR',
  category_group: 'Flood Control and Drainage',
  status: 'On-Going',
  progress: 45,
  award_amount: 17382116.29,
  contractor_raw: 'SILPEL BUILDERS (900565)',
  latitude: 6.7,
  // Present on every real record, so the card's sections can rely on them.
  bidders: [],
  risk: null,
} as unknown as Project

function setup(overrides: Partial<Parameters<typeof ProjectCard>[0]> = {}) {
  const onClose = vi.fn()
  render(
    <ProjectCard
      project={project}
      band={2}
      bandLabel="Worth a closer look"
      place="Brgy. Leling, Hagonoy, Davao del Sur"
      from={null}
      onClose={onClose}
      {...overrides}
    />,
  )
  return { onClose }
}

describe('ProjectCard', () => {
  it('shows the band, the record essentials, and the disclaimer', () => {
    setup()
    const card = screen.getByRole('dialog', { name: /CONSTRUCTION OF SEAWALL/ })
    expect(card).toHaveTextContent('Worth a closer look')
    expect(card).toHaveTextContent('MOCK-061526 · Flood Control and Drainage')
    expect(card).toHaveTextContent('Brgy. Leling, Hagonoy, Davao del Sur')
    expect(card).toHaveTextContent('SILPEL BUILDERS')
    expect(card).not.toHaveTextContent('900565')
    expect(card).toHaveTextContent('₱17.4M')
    expect(card).toHaveTextContent('On-going · 45% done')
    expect(card).toHaveTextContent('They are not findings of wrongdoing.')
  })

  it('says "Not recorded" for missing values', () => {
    setup({ project: { ...project, contractor_raw: null, award_amount: null } })
    expect(screen.getAllByText('Not recorded')).toHaveLength(2)
  })

  it('notes when a project has no location', () => {
    setup({ project: { ...project, latitude: null }, offMap: null })
    const note = screen.getByRole('note')
    expect(note).toHaveTextContent('Not on the map.')
    expect(note).toHaveTextContent('no location on record')
  })

  it('names the barangay the map shows instead', () => {
    setup({
      project: { ...project, latitude: null },
      offMap: { kind: 'barangay', name: 'Brgy. Sinawilan' },
    })
    expect(screen.getByRole('note')).toHaveTextContent(
      'Not on the map. Its exact spot isn’t recorded. The map shows Brgy. Sinawilan, the barangay its record names.',
    )
  })

  it('names the town when only the town is known', () => {
    setup({ project: { ...project, latitude: null }, offMap: { kind: 'town', name: 'Digos City' } })
    expect(screen.getByRole('note')).toHaveTextContent(
      'The map shows Digos City, the town its record names.',
    )
  })

  it('has no note for a project on the map', () => {
    setup()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('shows the band at once and placeholders while the record loads', () => {
    setup({ project: null })
    expect(screen.getByText('Worth a closer look')).toBeInTheDocument()
    expect(screen.getByLabelText('Loading the project')).toBeInTheDocument()
  })

  it('closes with the button or Escape', () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
