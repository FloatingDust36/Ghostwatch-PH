import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Legend } from './Legend'

const BANDS = ['Nothing unusual', 'A few red flags', 'Worth a closer look']

describe('Legend', () => {
  it('names the project bands when showing single columns', () => {
    render(<Legend bands={BANDS} grouped={false} unmapped={33464} />)
    for (const band of BANDS) expect(screen.getByText(band)).toBeInTheDocument()
    expect(screen.getByText(/Not yet scored/)).toBeInTheDocument()
  })

  it('describes area colors, not project bands, when grouped', () => {
    render(<Legend bands={BANDS} grouped unmapped={0} />)
    expect(screen.getByText('Much higher than usual')).toBeInTheDocument()
    expect(screen.queryByText('Worth a closer look')).not.toBeInTheDocument()
  })

  it('says how many projects are not on the map', () => {
    render(<Legend bands={BANDS} grouped={false} unmapped={33464} />)
    expect(screen.getByText(/33,464 projects have no location/)).toBeInTheDocument()
  })

  it('leaves out the note when every project is mapped', () => {
    render(<Legend bands={BANDS} grouped={false} unmapped={0} />)
    expect(screen.queryByText(/have no location/)).not.toBeInTheDocument()
  })
})
