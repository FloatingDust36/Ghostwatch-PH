import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DocumentFinding } from '../api/documents'
import { shortDate } from '../format/timeline'
import { hasRealData, realData, realProject } from '../test/realData'
import { CardDetails } from './CardDetails'

// The document check reads Supabase; here it gets fixed findings (or none) instead.
const findings = vi.hoisted(() => ({ value: [] as DocumentFinding[] }))
vi.mock('../api/documents', () => ({ documentFindings: async () => findings.value }))

async function setup(contractId: string) {
  const { project } = await realProject(contractId)
  render(<CardDetails project={project} />)
  return project
}
const open = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe.skipIf(!hasRealData)('CardDetails, on real projects', () => {
  it('opens "Red flags" with each one in plain language (24MC0100)', async () => {
    await setup('24MC0100')
    const button = screen.getByRole('button', { name: /Red flags/ })
    expect(button).toHaveTextContent('2')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByText(
        '3 of 12 components are labelled CAPIZ, but their coordinates are in Cotabato',
      ),
    ).toBeInTheDocument()
  })

  it('names its source and shows the record exactly as received (24A00682)', async () => {
    const data = await realData()
    const { project } = await realProject('24A00682')
    render(<CardDetails project={project} sourceRecord={(id) => data.sourceRecord(id)} />)
    open(/Sources/)
    expect(screen.getByText('Source').nextSibling).toHaveTextContent(
      'BetterGov’s copy of DPWH’s transparency data (Hugging Face)',
    )
    expect(screen.getByText('Retrieved').nextSibling).toHaveTextContent(
      shortDate(project.retrieved_at.slice(0, 10)),
    )
    expect(screen.queryByRole('link', { name: /DPWH|BetterGov/ })).not.toBeInTheDocument()
    open(/See the record as received/)
    const shown = await screen.findByLabelText('The record as received', {}, { timeout: 10_000 })
    const record = JSON.parse(shown.textContent!)
    // The source's own names and values, untouched; none of GhostWatch's own fields.
    expect(record).toMatchObject({ contractId: '24A00682', budget: 0, status_1: 'CP' })
    expect(record.advertisementDate).toBe('2025-05-27 00:00:00.0000000')
    expect(record).not.toHaveProperty('red_flags')
    expect(screen.getByRole('button', { name: 'Download it (JSON)' })).toBeInTheDocument()
  })

  it('shows what the AI review found, with its fields, only when there is some (24MC0100)', async () => {
    const { project } = await realProject('24MC0100')
    const reviewed = {
      ...project,
      ai_review: [
        {
          key: 'ai:1',
          title: 'Paid nothing on a completed project',
          why: 'The record says the project is completed, but the amount paid is zero.',
          fields: [
            { path: 'status', value: 'Completed' },
            { path: 'amountPaid', value: '0' },
          ],
        },
      ],
    }
    const { unmount } = render(<CardDetails project={reviewed} />)
    open(/AI review/)
    expect(screen.getByText('Paid nothing on a completed project')).toBeInTheDocument()
    expect(screen.getByText('amountPaid: 0')).toBeInTheDocument()
    expect(screen.getByText(/a watcher checked each of these/)).toBeInTheDocument()
    unmount()
    render(<CardDetails project={project} />)
    expect(screen.queryByRole('button', { name: /AI review/ })).toBeNull()
  })

  it('shows the satellite check with both pictures and its credit (24MC0100)', async () => {
    const { project } = await realProject('24MC0100')
    const picture = (date: string) => ({ item: 'S2', date, cloud: 3, url: `https://x/${date}.png` })
    render(
      <CardDetails
        project={{
          ...project,
          satellite: {
            key: 'sat:1',
            change: 'visible',
            what: 'A new structure stands at the center.',
            model: 'openrouter/test',
            before: picture('2021-05-02'),
            after: picture('2023-08-04'),
            credit:
              'Contains modified Copernicus Sentinel data, via Microsoft’s Planetary Computer (2021, 2023)',
          },
        }}
      />,
    )
    open(/Satellite check/)
    expect(screen.getByText('A change is visible at the site.')).toBeInTheDocument()
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('src'))).toEqual([
      'https://x/2021-05-02.png',
      'https://x/2023-08-04.png',
    ])
    expect(screen.getByText(/Copernicus Sentinel data/)).toBeInTheDocument()
  })

  it('says when there are no red flags (19C00039)', async () => {
    await setup('19C00039')
    expect(screen.getByText('No red flags in the records we checked.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Red flags/ })).not.toBeInTheDocument()
  })

  it('shows the full record, with missing values as "Not recorded" (24A00297)', async () => {
    await setup('24A00297')
    open(/Full record/)
    expect(screen.getByText('Approved budget ceiling (ABC)').nextSibling).toHaveTextContent(
      '₱82,025,000.00',
    )
    expect(screen.getByText('97.0%')).toBeInTheDocument() // ₱79,583,590.83 of the ceiling
    expect(screen.getByText('Source of funds').nextSibling).toHaveTextContent('Not recorded')
  })

  it('says what DPWH’s own site holds about it (22FC0015)', async () => {
    await setup('22FC0015')
    open(/Full record/)
    expect(screen.getByText('Site photos on DPWH’s site').nextSibling).toHaveTextContent('3')
    // The snapshot never has DPWH's own count of citizen reports, so the row isn't shown.
    expect(screen.queryByText('Citizen reports on DPWH’s site')).not.toBeInTheDocument()
    expect(screen.getByText('Camarines Norte DEO, Region V')).toBeInTheDocument()
  })

  it('draws the timeline, keeping a missing date in place (14K00302)', async () => {
    await setup('14K00302')
    open(/Timeline/)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent(`Advertised${shortDate('2014-12-18')}`)
    expect(items[1]).toHaveTextContent('+48 days')
    expect(items[2]).toHaveTextContent('AwardedNot recorded')
  })

  it('lists the bidders, the winner marked, without license numbers in the name (22FC0015)', async () => {
    await setup('22FC0015')
    open(/Bidders/)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('JAEJR ELECTRICAL, CONSTRUCTION & SUPPLY')
    expect(within(items[0]).getByText('Won')).toBeInTheDocument()
    expect(items[0]).toHaveTextContent('License 39000')
    expect(items[1]).toHaveTextContent('EUS CONSTRUCTION')
    expect(within(items[1]).queryByText('Won')).not.toBeInTheDocument()
  })

  it('links the real documents in a new tab (22FC0015)', async () => {
    const project = await setup('22FC0015')
    open(/Documents/)
    const link = screen.getByRole('link', { name: 'Contract agreement' })
    expect(link).toHaveAttribute('href', project.contract_agreement_url)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getAllByRole('link')).toHaveLength(4)
  })

  it('says which documents are not recorded (15DE0141 has none)', async () => {
    await setup('15DE0141')
    expect(screen.getByRole('button', { name: /Documents/ })).toHaveTextContent('0')
    open(/Documents/)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getAllByText('Not recorded')).toHaveLength(4)
  })
})

describe.skipIf(!hasRealData)('CardDetails, document check', () => {
  it('stays hidden until the project’s documents are read (24MC0100)', async () => {
    findings.value = []
    await setup('24MC0100')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole('button', { name: /Document check/ })).not.toBeInTheDocument()
  })

  it('shows each read document, with the passage where it differs (24MC0100)', async () => {
    findings.value = [
      {
        doc_type: 'contract_agreement',
        url: 'https://dcs.infrawatch.ph/contract_agreement/24MC0100/ca_24mc0100.pdf',
        status: 'read',
        reader: 'groq/openai/gpt-oss-120b',
        red_flags: [],
        checked_at: '2026-11-09T00:00:00Z',
      },
      {
        doc_type: 'notice_of_award',
        url: 'https://dcs.infrawatch.ph/notice_of_award/24MC0100/24mc0100.pdf',
        status: 'read',
        reader: 'groq/openai/gpt-oss-120b',
        red_flags: [
          {
            code: 'doc_amount_mismatch',
            field: 'award_amount',
            value: '2885000.01',
            found: '3000000.00',
            quote: 'P3,000,000.00',
          },
        ],
        checked_at: '2026-11-09T00:00:00Z',
      },
    ]
    await setup('24MC0100')
    const button = await screen.findByRole('button', { name: /Document check/ })
    expect(button).toHaveTextContent('1')
    fireEvent.click(button)
    const items = screen.getAllByRole('link', { name: /Notice of award|Contract agreement/ })
    expect(items.map((a) => a.textContent)).toEqual(['Notice of award', 'Contract agreement'])
    expect(screen.getByText('A different contract amount')).toBeInTheDocument()
    expect(
      screen.getByText('The notice of award says ₱3,000,000.00; the record says ₱2,885,000.01.'),
    ).toBeInTheDocument()
    expect(screen.getByText('P3,000,000.00')).toBeInTheDocument()
    expect(screen.getByText('Agrees with the record')).toBeInTheDocument()
    expect(screen.getByText(/by gpt-oss-120b/)).toBeInTheDocument()
  })
})
