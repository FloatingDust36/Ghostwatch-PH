import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Places } from '../data'
import { Welcome } from './Welcome'

const at = {
  center: [0, 0] as [number, number],
  bbox: [0, 0, 1, 1] as [number, number, number, number],
}
const places: Places = {
  regions: [{ name: 'Region III', ...at }],
  provinces: [{ name: 'Bulacan', region: 0, psgc: '', ...at }],
  municipalities: [
    { name: 'City of Malolos (Capital)', province: 0, psgc: '', ...at },
    { name: 'Hagonoy', province: 0, psgc: '', ...at },
    { name: 'Quezon City', province: 0, psgc: '', ...at },
  ],
}

function setup(onLocate = vi.fn(async () => {})) {
  const onPickTown = vi.fn()
  const onSkip = vi.fn()
  render(<Welcome places={places} onPickTown={onPickTown} onLocate={onLocate} onSkip={onSkip} />)
  return { onPickTown, onSkip, onLocate, search: screen.getByRole('combobox') }
}

describe('Welcome', () => {
  it('asks where you live', () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'Where do you live?' })).toBeInTheDocument()
  })

  it('suggests cities before anything is typed', () => {
    setup()
    expect(screen.getByRole('option', { name: /Quezon City/ })).toBeInTheDocument()
  })

  it('finds a town as you type and picks it with Enter', () => {
    const { onPickTown, search } = setup()
    fireEvent.change(search, { target: { value: 'malo' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPickTown).toHaveBeenCalledWith(expect.objectContaining({ name: 'Malolos City' }))
  })

  it('moves through results with the arrow keys', () => {
    const { onPickTown, search } = setup()
    fireEvent.change(search, { target: { value: 'bulacan' } })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPickTown).toHaveBeenCalledWith(expect.objectContaining({ name: 'Malolos City' }))
  })

  it('says when nothing matches', () => {
    const { search } = setup()
    fireEvent.change(search, { target: { value: 'atlantis' } })
    expect(screen.getByText('No town or city by that name.')).toBeInTheDocument()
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
