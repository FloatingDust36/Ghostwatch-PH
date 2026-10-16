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
    setup({ project: { ...project, latitude: null } })
    expect(screen.getByText(/no location on record/)).toBeInTheDocument()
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
