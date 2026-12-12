import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { hasRealData, realData, realLookup, realProject } from '../test/realData'
import type { SiteItem } from './CardDetails'
import { ProjectCard } from './ProjectCard'
import { projectPlace } from './useOpenProject'

/** The card as the map opens it for a real project: its band, place, and sites. */
async function setup(
  contractId: string,
  overrides: Partial<Parameters<typeof ProjectCard>[0]> = {},
) {
  const data = await realData()
  const lookup = await realLookup()
  const { index, project } = await realProject(contractId)
  const first = data.sites.start[index]
  const sites: SiteItem[] = project.sites.map((site, k) => ({
    row: first + k,
    place: projectPlace(data, lookup, index, project, first + k),
    work: site.type_of_work ?? site.infra_type ?? 'Work',
    onMap: !Number.isNaN(data.sites.lng[first + k]),
  }))
  const band = data.projects.band[index]
  const onClose = vi.fn()
  const onShowSite = vi.fn()
  render(
    <ProjectCard
      project={project}
      band={band}
      bandLabel={data.manifest.lookups.bands[band]}
      place={projectPlace(data, lookup, index, project)}
      sites={sites}
      currentSite={first}
      onShowSite={onShowSite}
      from={null}
      onClose={onClose}
      {...overrides}
    />,
  )
  return { onClose, onShowSite, first }
}

describe.skipIf(!hasRealData)('ProjectCard, on real projects', () => {
  it('shows the band, the record essentials, and the disclaimer (22FC0015)', async () => {
    await setup('22FC0015')
    const card = screen.getByRole('dialog', { name: /CONSTRUCTION OF MALE BARRACKS/ })
    expect(card).toHaveTextContent('Worth a closer look')
    expect(card).toHaveTextContent('22FC0015 · Buildings and Facilities')
    expect(card).toHaveTextContent('Camarines Norte') // counted from its labels (ADR 0024)
    expect(card).toHaveTextContent('JAEJR ELECTRICAL, CONSTRUCTION & SUPPLY')
    expect(card).not.toHaveTextContent('(39000)')
    expect(card).toHaveTextContent('₱14.3M')
    expect(card).toHaveTextContent('Completed')
    expect(card).toHaveTextContent('They are not findings of wrongdoing.')
  })

  it('offers its reports beside reporting it (22FC0015)', async () => {
    const onShowReports = vi.fn()
    await setup('22FC0015', { reports: 5, onShowReports })
    expect(
      screen.getByRole('link', { name: 'Report what you see at this project' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View Reports 5' }))
    expect(onShowReports).toHaveBeenCalled()
  })

  it('shows what the AI found under AI Findings, apart from the red flags (22FC0015)', async () => {
    await setup('22FC0015', {
      aiFindings: {
        report: {
          contract_id: '22FC0015',
          published_at: '2026-12-04T02:00:00Z',
          record: [
            { key: 'ai:1', title: 'Paid nothing on a completed project', why: 'Zero.', fields: [] },
          ],
          photos: null,
          documents: [],
        },
        comments: [],
      },
    })
    const open = screen.getByRole('button', { name: /AI Findings/ })
    expect(open).toHaveTextContent('1')
    expect(screen.queryByText('Paid nothing on a completed project')).not.toBeInTheDocument()
    fireEvent.click(open)
    expect(screen.getByText('Paid nothing on a completed project')).toBeInTheDocument()
  })

  it('has no AI Findings section for a project that was not processed (22FC0015)', async () => {
    await setup('22FC0015')
    expect(screen.queryByRole('button', { name: /AI Findings/ })).not.toBeInTheDocument()
  })

  it('says when a project has no reports yet (22FC0015)', async () => {
    await setup('22FC0015', { reports: 0 })
    expect(screen.getByRole('button', { name: 'No Reports Yet' })).toBeDisabled()
  })

  it('says "Not recorded" for a missing contract amount (15CN0118)', async () => {
    await setup('15CN0118')
    expect(screen.getByText('Contract amount').nextSibling).toHaveTextContent('Not recorded')
  })

  it('says "Not recorded" for a missing contractor (15GM0115)', async () => {
    await setup('15GM0115')
    expect(screen.getByText('Contractor').nextSibling).toHaveTextContent('Not recorded')
  })

  it('leaves "not on the map" to its Red flags section, with no note of its own (15AD0157)', async () => {
    await setup('15AD0157')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Red Flags/ })).toBeInTheDocument()
  })

  it('lists a contract’s sites, each going to its spot on the map (24MC0100, 12)', async () => {
    const { onShowSite, first } = await setup('24MC0100')
    expect(screen.getByRole('dialog')).toHaveTextContent('one of 12 sites')
    fireEvent.click(screen.getByRole('button', { name: /^Sites/ }))
    const buttons = screen.getAllByRole('button').filter((b) => b.closest('ul'))
    fireEvent.click(buttons[5]) // component 6, one of those labelled CAPIZ
    expect(onShowSite).toHaveBeenCalledWith(first + 5)
  })

  it('marks the sites that have no pin (15DF0161: one of two)', async () => {
    await setup('15DF0161')
    fireEvent.click(screen.getByRole('button', { name: /^Sites/ }))
    expect(screen.getAllByText('Not pinned on the map')).toHaveLength(1)
  })

  it('shows the band at once and placeholders while the record loads', async () => {
    await setup('22FC0015', { project: null })
    expect(screen.getByText('Worth a closer look')).toBeInTheDocument()
    expect(screen.getByLabelText('Loading the project')).toBeInTheDocument()
  })

  it('closes with the button or Escape', async () => {
    const { onClose } = await setup('22FC0015')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
