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

  it('shows italics, bold inside lists, numbered steps, and code, with no asterisks left', () => {
    const { container } = render(
      <ReplyText
        text={
          '### Projects in *Borbon*\n' +
          '1. **Contract 16C00021:** a ***bridge***, _completed_\n' +
          '2. **Status: `Ongoing`**\n' +
          '* Worth a closer look\n' +
          '---\n' +
          'See [the record](https://example.org) for more. **Note'
        }
      />,
    )
    expect(container.querySelector('em')?.textContent).toBe('Borbon')
    expect([...container.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual([
      'Contract 16C00021: a bridge, completed',
      'Status: Ongoing',
    ])
    expect(container.querySelector('ol strong em')?.textContent).toBe('bridge')
    expect(container.querySelector('code')?.textContent).toBe('Ongoing')
    expect([...container.querySelectorAll('ul li')].map((li) => li.textContent)).toEqual([
      'Worth a closer look',
    ])
    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toContain('See the record for more. Note')
    expect(container.textContent).not.toMatch(/[*_`#]|---/)
  })

  it('leaves a lone asterisk between numbers alone', () => {
    const { container } = render(<ReplyText text="2 * 3 is 6" />)
    expect(container.textContent).toBe('2 * 3 is 6')
  })

  it('draws a table the model wrote as a table, without its bars', () => {
    const { container } = render(
      <ReplyText
        text={
          '| Band | Projects |\n|---|---|\n| Nothing unusual | 7,781 |\n| Worth a closer look | 1,276 |'
        }
      />,
    )
    expect([...container.querySelectorAll('tbody tr')].map((tr) => tr.textContent)).toEqual([
      'Nothing unusual7,781',
      'Worth a closer look1,276',
    ])
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Band',
      'Projects',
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

    fireEvent.click(screen.getByRole('button', { name: 'How do I report a project?' }))
    expect(await screen.findByText('Red flags warrant a closer look.')).toBeInTheDocument()
    expect(sessionStorage.getItem('gw-ghost')).toContain('How do I report a project?')

    fireEvent.click(screen.getByRole('button', { name: 'New Conversation' }))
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
