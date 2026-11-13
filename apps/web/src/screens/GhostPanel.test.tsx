import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GhostError, type GhostStep } from '../api/ghost'
import type { LoopDeps } from '../ghost/loop'
import { GhostPanel, ReplyText } from './GhostPanel'

afterEach(() => sessionStorage.clear())

describe("Ghost's replies", () => {
  it('shows bold words and lists, and never runs markup', () => {
    const { container } = render(
      <ReplyText
        text={'Cebu has **9,057** projects:\n- Roads\n- Bridges\n<img src=x onerror=alert(1)>'}
      />,
    )
    expect(container.querySelector('strong')?.textContent).toBe('9,057')
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Roads',
      'Bridges',
    ])
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('turns a table the model wrote anyway into a list', () => {
    const { container } = render(
      <ReplyText
        text={
          '| Band | Projects |\n|---|---|\n| Nothing unusual | 7,781 |\n| Worth a closer look | 1,276 |'
        }
      />,
    )
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Nothing unusual: 7,781',
      'Worth a closer look: 1,276',
    ])
    expect(container.textContent).not.toContain('|')
  })
})

/** Ghost's loop with a stand-in gateway; the map isn't reached by these answers. */
function deps(step: () => Promise<GhostStep>): LoopDeps {
  return {
    step: vi.fn(step),
    view: () => ({ view: 'map' }),
    ctx: () => {
      throw new Error('no tools in these answers')
    },
    map: () => {
      throw new Error('no actions in these answers')
    },
  }
}

describe("Ghost's panel", () => {
  it('asks, shows the reply, keeps it in the tab, and starts over on request', async () => {
    const d = deps(async () => ({
      type: 'reply',
      text: 'Red flags warrant a closer look.',
      model: 't',
    }))
    render(<GhostPanel deps={d} onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Ghost' })).toHaveTextContent(
      'this site keeps nothing',
    )

    fireEvent.click(screen.getByRole('button', { name: 'How do I report a project?' }))
    expect(await screen.findByText('Red flags warrant a closer look.')).toBeInTheDocument()
    expect(sessionStorage.getItem('gw-ghost')).toContain('How do I report a project?')

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }))
    expect(screen.queryByText('Red flags warrant a closer look.')).toBeNull()
    expect(sessionStorage.getItem('gw-ghost')).toBeNull()
  })

  it('says when Ghost is busy, and gives the question back', async () => {
    const d = deps(() => Promise.reject(new GhostError('Ghost is busy right now.', 503)))
    render(<GhostPanel deps={d} onClose={() => {}} />)
    const box = screen.getByLabelText('Ask Ghost')
    fireEvent.change(box, { target: { value: 'What are the projects in Cebu?' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Ghost is busy right now.')
    await waitFor(() => expect(box).toHaveValue('What are the projects in Cebu?'))
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(
      <GhostPanel
        deps={deps(async () => ({ type: 'reply', text: '', model: 't' }))}
        onClose={onClose}
      />,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
