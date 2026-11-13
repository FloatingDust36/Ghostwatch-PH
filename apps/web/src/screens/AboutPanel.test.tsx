import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { RED_FLAG_CODES, type Manifest } from '../data'
import { RED_FLAG_CHECKS, RED_FLAG_LABELS } from '../format/redFlags'
import { BAND_RULES } from '../format/siteText'
import { hasRealData, realData } from '../test/realData'
import { AboutPanel } from './AboutPanel'

let manifest: Manifest
beforeAll(async () => {
  if (hasRealData) manifest = (await realData()).manifest
})

describe.skipIf(!hasRealData)('About this map, with the real snapshot', () => {
  it('explains the bands and every red flag, and says red flags are not findings', () => {
    render(<AboutPanel manifest={manifest} onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'About this map' })).toBeInTheDocument()
    for (const band of manifest.lookups.bands) expect(screen.getByText(band)).toBeInTheDocument()
    expect(screen.getByText(BAND_RULES[1])).toBeInTheDocument()
    for (const code of RED_FLAG_CODES) {
      expect(screen.getByText(RED_FLAG_LABELS[code])).toBeInTheDocument()
      expect(screen.getByText(RED_FLAG_CHECKS[code])).toBeInTheDocument()
    }
    expect(screen.getByText(/they are not findings of wrongdoing/)).toBeInTheDocument()
    expect(screen.getByText(/not legal boundaries/)).toBeInTheDocument()
  })

  it('credits every source, the basemap included', () => {
    render(<AboutPanel manifest={manifest} onClose={() => {}} />)
    for (const source of manifest.sources) {
      expect(screen.getByRole('link', { name: source.name })).toBeInTheDocument()
    }
    for (const name of ['OpenStreetMap contributors', 'OpenMapTiles', 'OpenFreeMap']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument()
    }
    expect(screen.getByText(/Department of Public Works and Highways/)).toBeInTheDocument()
  })

  it('closes on Escape and with its button', () => {
    const onClose = vi.fn()
    render(<AboutPanel manifest={manifest} onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
