import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Places } from '../data'
import { hasRealData, realData } from '../test/realData'
import { Welcome } from './Welcome'

let places: Places
beforeAll(async () => {
  if (hasRealData) places = (await realData()).places
})

function setup(onLocate = vi.fn(async () => {})) {
  const onPickMunicipality = vi.fn()
  const onSkip = vi.fn()
  render(
    <Welcome
      places={places}
      onPickMunicipality={onPickMunicipality}
      onLocate={onLocate}
      onSkip={onSkip}
    />,
  )
  return { onPickMunicipality, onSkip, onLocate, search: screen.getByRole('combobox') }
}

describe.skipIf(!hasRealData)('Welcome, with the real places', () => {
  it('asks where you live', () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'Where do you live?' })).toBeInTheDocument()
  })

  it('suggests cities before anything is typed', () => {
    setup()
    expect(screen.getByRole('option', { name: /Quezon City/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Cebu City/ })).toBeInTheDocument()
  })

  it('finds a city as you type and picks it with Enter', () => {
    const { onPickMunicipality, search } = setup()
    fireEvent.change(search, { target: { value: 'malolos' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPickMunicipality).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Malolos City' }),
    )
  })

  it('moves through results with the arrow keys', () => {
    const { onPickMunicipality, search } = setup()
    // "bulacan": the municipality named Bulacan first, then the province's others, A to Z.
    fireEvent.change(search, { target: { value: 'bulacan' } })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPickMunicipality).toHaveBeenCalledWith(expect.objectContaining({ name: 'Angat' }))
  })

  it('says when nothing matches', () => {
    const { search } = setup()
    fireEvent.change(search, { target: { value: 'atlantis' } })
    expect(screen.getByText('No city or municipality by that name.')).toBeInTheDocument()
  })

  it('explains why your location could not be used', async () => {
    setup(vi.fn(async () => Promise.reject(new Error('Location is turned off for this site.'))))
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Location is turned off for this site.'),
    )
    expect(screen.getByRole('button', { name: 'Use my location' })).toBeEnabled()
  })

  it('can be skipped with the button or Escape', () => {
    const { onSkip, search } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Skip and show the whole country' }))
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(onSkip).toHaveBeenCalledTimes(2)
  })
})
