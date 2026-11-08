import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Manifest } from '../data'
import { hasRealData, realData } from '../test/realData'
import { Legend } from './Legend'

let manifest: Manifest
beforeAll(async () => {
  if (hasRealData) manifest = (await realData()).manifest
})

describe.skipIf(!hasRealData)('Legend, with the real snapshot', () => {
  it('names the project bands when showing single columns', () => {
    render(<Legend bands={manifest.lookups.bands} grouped={false} unmapped={0} />)
    for (const band of ['Nothing unusual', 'A few red flags', 'Worth a closer look']) {
      expect(screen.getByText(band)).toBeInTheDocument()
    }
    expect(screen.getByText(/Each kind of red flag/)).toBeInTheDocument()
  })

  it('describes area colors, not project bands, when grouped', () => {
    render(<Legend bands={manifest.lookups.bands} grouped unmapped={0} />)
    expect(screen.getByText('Much higher than usual')).toBeInTheDocument()
    expect(screen.queryByText('Worth a closer look')).not.toBeInTheDocument()
  })

  it('says how many projects are not pinned', () => {
    render(
      <Legend bands={manifest.lookups.bands} grouped={false} unmapped={manifest.counts.unmapped} />,
    )
    expect(
      screen.getByText('33,674 projects have no coordinates and aren’t pinned on the map.'),
    ).toBeInTheDocument()
  })

  it('leaves out the note when every project is pinned', () => {
    render(<Legend bands={manifest.lookups.bands} grouped={false} unmapped={0} />)
    expect(screen.queryByText(/no coordinates/)).not.toBeInTheDocument()
  })
})
