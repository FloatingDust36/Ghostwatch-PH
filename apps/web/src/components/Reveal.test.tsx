import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Reveal } from './Reveal'

describe('Reveal', () => {
  it('shows what is inside at once where the browser cannot tell what is on screen', async () => {
    const { container } = render(
      <Reveal>
        <p>Open data</p>
      </Reveal>,
    )
    expect(screen.getByText('Open data')).toBeInTheDocument()
    // jsdom has no IntersectionObserver, so it is shown straight away.
    await screen.findByText('Open data')
    expect(container.firstElementChild).toHaveAttribute('data-shown', 'true')
  })
})
