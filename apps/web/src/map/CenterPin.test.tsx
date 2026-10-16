import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CenterPin } from './CenterPin'

const place = { primary: 'Brgy. Cofradia', secondary: 'Malolos City, Bulacan', onLand: true }
const label = () => screen.getByRole('status', { name: 'Place at the center of the map' })

describe('CenterPin', () => {
  it('names the place once the pin has landed', () => {
    render(<CenterPin lifted={false} place={place} />)
    expect(label()).toHaveTextContent('Brgy. Cofradia')
    expect(label()).toHaveTextContent('Malolos City, Bulacan')
  })

  it('hides the name while the map moves', () => {
    render(<CenterPin lifted place={place} />)
    expect(label()).toBeEmptyDOMElement()
  })

  it('shows just the name, with no lead-in word', () => {
    render(<CenterPin lifted={false} place={place} />)
    expect(label().textContent).toBe('Brgy. CofradiaMalolos City, Bulacan')
  })
})
