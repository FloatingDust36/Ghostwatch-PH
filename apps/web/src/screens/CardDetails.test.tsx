import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { shortDate } from '../format/timeline'
import { hasRealData, realProject } from '../test/realData'
import { CardDetails } from './CardDetails'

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
    expect(screen.getByText('Citizen reports on DPWH’s site').nextSibling).toHaveTextContent(
      'Not recorded',
    )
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
