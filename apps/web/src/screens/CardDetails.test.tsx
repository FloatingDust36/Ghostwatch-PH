import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Project } from '../data'
import { CardDetails } from './CardDetails'

const project = {
  contract_id: 'MOCK-000068',
  status: 'Completed',
  category: 'Bridges',
  infra_year: 2016,
  program_name: 'Regular Infra',
  source_of_funds: null,
  budget: 2190045.93,
  abc: 2160959.84,
  award_amount: 2124022.86,
  progress: 100,
  region: 'Region XI',
  deo: 'Davao del Sur DEO',
  advertisement_date: '2016-07-11',
  bid_submission_deadline: '2016-08-07',
  date_of_award: null,
  contract_effectivity_date: '2016-10-19',
  start_date: '2016-11-01',
  completion_date: '2017-02-20',
  expiry_date: '2017-05-16',
  contract_agreement_url: 'https://documents.mock.invalid/contract_agreement/x.pdf',
  notice_of_award_url: null,
  notice_to_proceed_url: null,
  advertisement_url: 'https://documents.mock.invalid/advertisement/x.pdf',
  bidders: [
    {
      bidder_name: 'KELSA ENGINEERING (904046)',
      pcab_id: '904046',
      participation: 100,
      is_winner: false,
    },
    {
      bidder_name: 'SAVINPRI ENGINEERING (900453)',
      pcab_id: '900453',
      participation: 100,
      is_winner: true,
    },
  ],
  risk: {
    score: 0.6,
    band: 2,
    model_version: 'mock',
    signals: [
      { code: 'few_bidders', bidders: 1 },
      { code: 'near_duplicate', similar_to: 'MOCK-004512', similarity: 0.93 },
    ],
  },
} as unknown as Project

function setup(overrides: Partial<Project> = {}, mock = true) {
  const onOpenRelated = vi.fn()
  render(
    <CardDetails
      project={{ ...project, ...overrides }}
      mock={mock}
      onOpenRelated={onOpenRelated}
    />,
  )
  return { onOpenRelated }
}
const open = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('CardDetails', () => {
  it('opens "What we noticed" with each signal in plain language', () => {
    setup()
    const button = screen.getByRole('button', { name: /What we noticed/ })
    expect(button).toHaveTextContent('2')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Only 1 company bid')).toBeInTheDocument()
    expect(screen.getByText(/93% the same as another project/)).toBeInTheDocument()
  })

  it('opens the project a near-duplicate points to', () => {
    const { onOpenRelated } = setup()
    open(/What we noticed/)
    fireEvent.click(screen.getByRole('button', { name: 'Open MOCK-004512' }))
    expect(onOpenRelated).toHaveBeenCalledWith('MOCK-004512')
  })

  it('says when nothing unusual was found, or when it is not scored yet', () => {
    setup({ risk: { score: 0.1, band: 0, model_version: 'mock', signals: [] } })
    expect(screen.getByText('Nothing unusual in the records we checked.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /What we noticed/ })).not.toBeInTheDocument()
  })

  it('explains an unscored project', () => {
    setup({ risk: null })
    expect(screen.getByText(/still in procurement/)).toBeInTheDocument()
  })

  it('shows the full record, with missing values as "Not recorded"', () => {
    setup()
    open(/Full record/)
    expect(screen.getByText('Approved budget ceiling (ABC)')).toBeInTheDocument()
    expect(screen.getByText('98.3%')).toBeInTheDocument() // contract amount vs ceiling
    expect(screen.getByText('Source of funds').nextSibling).toHaveTextContent('Not recorded')
  })

  it('says what DPWH’s own site holds about it', () => {
    setup({ has_images: true, total_images: 10, report_count: null })
    open(/Full record/)
    expect(screen.getByText('Site photos on DPWH’s site').nextSibling).toHaveTextContent('10')
    expect(screen.getByText('Citizen reports on DPWH’s site').nextSibling).toHaveTextContent(
      'Not recorded',
    )
  })

  it('draws the timeline, keeping a missing date in place', () => {
    setup()
    open(/Timeline/)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('AdvertisedJul 11, 2016')
    expect(items[2]).toHaveTextContent('AwardedNot recorded')
    expect(items[1]).toHaveTextContent('+27 days')
  })

  it('lists the bidders with the winner first', () => {
    setup()
    open(/Bidders/)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('SAVINPRI ENGINEERING')
    expect(within(items[0]).getByText('Won')).toBeInTheDocument()
    expect(items[0]).not.toHaveTextContent('(900453)')
  })

  it('shows mock documents as placeholders, not links', () => {
    setup()
    open(/Documents/)
    expect(screen.getAllByText('Mock document')).toHaveLength(2)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('links real documents in a new tab', () => {
    setup({ contract_agreement_url: 'https://dcs.infrawatch.ph/a.pdf' }, false)
    open(/Documents/)
    const link = screen.getByRole('link', { name: 'Contract agreement' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
