import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { publishedAt, publishedRecord } from '../api/published'
import { shortDate } from '../format/timeline'
import { hasRealData, realData, realProject } from '../test/realData'
import { CardDetails } from './CardDetails'

vi.mock('../api/published', () => ({
  publishedRecord: vi.fn(async () => ({ contractId: 'published' })),
  publishedAt: vi.fn(async () => '2026-12-12T00:44:41+00:00'),
}))

async function setup(contractId: string) {
  const { project } = await realProject(contractId)
  render(<CardDetails project={project} />)
  return project
}
const open = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe.skipIf(!hasRealData)('CardDetails, on real projects', () => {
  it('opens "Red flags" with each one in plain language (24MC0100)', async () => {
    await setup('24MC0100')
    const button = screen.getByRole('button', { name: /Red Flags/ })
    expect(button).toHaveTextContent('4')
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
    open(/See the Record as Received/)
    const shown = await screen.findByLabelText('The record as received', {}, { timeout: 10_000 })
    const record = JSON.parse(shown.textContent!)
    // The source's own names and values, untouched; none of GhostWatch's own fields.
    expect(record).toMatchObject({ contractId: '24A00682', budget: 0, status_1: 'CP' })
    expect(record.advertisementDate).toBe('2025-05-27 00:00:00.0000000')
    expect(record).not.toHaveProperty('red_flags')
    expect(screen.getByRole('button', { name: 'Download It (JSON)' })).toBeInTheDocument()
  })

  it('shows a fetched project the answer that was published with it', async () => {
    const { project } = await realProject('24MC0100')
    render(<CardDetails project={{ ...project, source: 'api.transparency.dpwh.gov.ph' }} />)
    open(/Sources/)
    open(/See the Record as Received/)
    expect(await screen.findByLabelText('The record as received')).toHaveTextContent('"published"')
    expect(publishedRecord).toHaveBeenCalledWith('24MC0100')
  })

  it('says when an administrator published a fetched project, not when DPWH was asked', async () => {
    const { project } = await realProject('24MC0100')
    render(<CardDetails project={{ ...project, source: 'api.transparency.dpwh.gov.ph' }} />)
    open(/Sources/)
    expect(await screen.findByText('Published on')).toBeInTheDocument()
    expect(screen.getByText('Published on').nextSibling).toHaveTextContent('Dec 12, 2026')
    expect(screen.queryByText('Retrieved')).not.toBeInTheDocument()
    expect(publishedAt).toHaveBeenCalledWith('24MC0100')
  })

  it('shows AI findings only as a watcher confirmed them, not from the record (24MC0100)', async () => {
    const { project } = await realProject('24MC0100')
    render(
      <CardDetails
        project={{
          ...project,
          ai_review: [{ key: 'ai:1', title: 'Paid nothing', why: 'Zero.', fields: [] }],
          photo_review: {
            photos: [],
            findings: [{ key: 'photo:1', title: 'A signboard', why: 'It differs.', photos: [1] }],
            model: 'openrouter/test',
          },
        }}
      />,
    )
    expect(
      screen.queryByRole('button', { name: /AI Findings|AI Review|Site Photos|Document Check/ }),
    ).toBeNull()
    expect(screen.queryByText(/Paid nothing|A signboard/)).toBeNull()
  })

  it('says when there are no red flags (19C00039)', async () => {
    await setup('19C00039')
    expect(screen.getByText('No red flags in the records we checked.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Red Flags/ })).not.toBeInTheDocument()
  })

  it('shows the full record, with missing values as "Not recorded" (24A00297)', async () => {
    await setup('24A00297')
    open(/Full Record/)
    expect(screen.getByText('Approved budget ceiling (ABC)').nextSibling).toHaveTextContent(
      '₱82,025,000.00',
    )
    expect(screen.getByText('97.0%')).toBeInTheDocument() // ₱79,583,590.83 of the ceiling
    expect(screen.getByText('Source of funds').nextSibling).toHaveTextContent('Not recorded')
  })

  it('says what DPWH’s own site holds about it (22FC0015)', async () => {
    await setup('22FC0015')
    open(/Full Record/)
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
    const link = screen.getByRole('link', { name: 'Contract Agreement' })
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
