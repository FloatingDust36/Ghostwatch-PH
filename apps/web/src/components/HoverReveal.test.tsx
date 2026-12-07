import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HoverReveal } from './HoverReveal'

describe('HoverReveal', () => {
  it('is a decorative background: hidden from assistive technology, with picture-only images', () => {
    const { getByTestId, container } = render(<HoverReveal />)
    expect(getByTestId('hover-reveal')).toHaveAttribute('aria-hidden', 'true')
    const images = container.querySelectorAll('img')
    expect(images).toHaveLength(3) // the whole building, the hollow one, and the magnifying glass
    for (const image of images) expect(image).toHaveAttribute('alt', '')
  })
})
