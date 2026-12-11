import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GhostButton } from './GhostPanel'

const line = {
  id: 'q',
  text: 'Try asking: “How do I report a project?”',
  question: 'How do I report a project?',
}

describe('Ghost’s button and what it says', () => {
  it('shows no bubble without a line', () => {
    render(<GhostButton open={false} onClick={() => {}} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says its line, and clicking the line hands it back to be asked', () => {
    const onSpeak = vi.fn()
    render(<GhostButton open={false} onClick={() => {}} line={line} onSpeak={onSpeak} />)
    expect(screen.getByRole('status')).toHaveTextContent('How do I report a project?')
    fireEvent.click(screen.getByRole('button', { name: /Try asking/ }))
    expect(onSpeak).toHaveBeenCalledWith(line)
  })

  it('stops its tips on the close button', () => {
    const onPutAway = vi.fn()
    render(<GhostButton open={false} onClick={() => {}} line={line} onPutAway={onPutAway} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stop these tips' }))
    expect(onPutAway).toHaveBeenCalledTimes(1)
  })

  it('says nothing while the panel is open', () => {
    render(<GhostButton open onClick={() => {}} line={line} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
