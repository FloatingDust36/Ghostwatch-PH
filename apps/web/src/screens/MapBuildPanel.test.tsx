import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MapBuildState, StaffApi } from '../api/staff'
import { MapBuildPanel } from './MapBuildPanel'
import { buildSummary } from './mapBuildWords'

const state = (waiting: number, extra: Partial<MapBuildState> = {}): MapBuildState => ({
  built_at: '2026-12-08T10:00:00+00:00',
  waiting,
  latest: null,
  ...extra,
})

let storageState = { used: 412e6, limit: 1e9, full: false, share: 0.412 }

function panel(found: MapBuildState) {
  const api = {
    mapBuild: vi.fn(() => Promise.resolve(found)),
    startMapBuild: vi.fn(() => Promise.resolve({ id: 1 })),
    storage: vi.fn(() => Promise.resolve(storageState)),
  } as unknown as StaffApi
  render(<MapBuildPanel api={api} />)
  return api
}

describe('MapBuildPanel', () => {
  it('says how many published projects wait, and builds on the button', async () => {
    const api = panel(state(3))
    expect(await screen.findByText(/3 published projects wait/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Build the Map’s Files' }))
    await waitFor(() => expect(api.startMapBuild).toHaveBeenCalledOnce())
  })

  it('has nothing to build when every published project is in the files', async () => {
    panel(state(0))
    expect(await screen.findByText(/Every published project is in the map’s files/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Build the Map’s Files' })).toBeDisabled()
  })

  it('shows a build that did not finish', async () => {
    panel(
      state(1, {
        latest: {
          id: 4,
          state: 'failed',
          started_at: '',
          finished_at: null,
          changed: null,
          files: null,
          error: 'the site did not answer',
        },
      }),
    )
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('did not answer'))
  })

  it('words one project, and a build that is running', () => {
    expect(buildSummary(state(1))).toContain('1 published project waits')
    const running = state(2, { latest: { state: 'running' } as MapBuildState['latest'] })
    expect(buildSummary(running)).toBe('Building the map’s files…')
  })

  it('says how full Storage is, and when copies of documents have stopped', async () => {
    panel(state(0))
    expect(await screen.findByText(/41% of 1 GB used/)).toBeVisible()
    storageState = { used: 830e6, limit: 1e9, full: true, share: 0.83 }
    panel(state(0))
    expect(
      await screen.findByText(/83% of 1 GB used. Copies of documents are not made/),
    ).toBeVisible()
  })
})
