import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProjectList, ReplyText } from './GhostPanel'

describe('a reply with a table', () => {
  const text = [
    'Here are the two places side by side:',
    '',
    '| Place | Projects | Worth a closer look |',
    '| --- | ---: | ---: |',
    '| Cebu | 9,057 | 6,797 |',
    '| Leyte | 4,100 | 2,900 |',
    '',
    'Want me to open one?',
  ].join('\n')

  it('shows a real table with its header and rows', () => {
    render(<ReplyText text={text} />)
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Place',
      'Projects',
      'Worth a closer look',
    ])
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('cell', { name: '9,057' })).toHaveAttribute('data-number', 'true')
    expect(screen.getByRole('cell', { name: 'Cebu' })).toHaveAttribute('data-number', 'false')
    expect(screen.getByText('Want me to open one?')).toBeInTheDocument()
  })

  it('draws rows split by tabs as a table too', () => {
    render(<ReplyText text={'Province\tProjects\nCebu\t9,057\nLeyte\t6,693'} />)
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Province',
      'Projects',
    ])
    expect(screen.getByRole('cell', { name: '6,693' })).toBeInTheDocument()
  })

  it('shows a table without a header row too', () => {
    render(<ReplyText text={'| Cebu | 9,057 |\n| Leyte | 4,100 |'} />)
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0)
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })
})

describe('the projects Ghost found', () => {
  const projects = [
    {
      contract_id: '24H00173',
      title: 'Ensure Safe and Reliable National Road System',
      where: 'Balamban, Cebu',
      band: 'Worth a closer look',
      contract_text: '₱712 M',
    },
    {
      contract_id: '19HH0242',
      title: 'Construction of Multi-Purpose Building',
      where: 'Cebu City, Cebu',
      band: 'Nothing unusual',
      contract_text: '₱41 M',
    },
  ]

  it('lists each project with its ID, title, place, value and band', () => {
    render(
      <ProjectList
        projects={projects}
        note="Showing 2 of 9,057 projects in Cebu, largest contracts first"
        onOpen={() => {}}
      />,
    )
    expect(screen.getByText(/Showing 2 of 9,057 projects in Cebu/)).toBeInTheDocument()
    const first = screen.getByRole('button', { name: /24H00173/ })
    expect(first).toHaveTextContent('Ensure Safe and Reliable National Road System')
    expect(first).toHaveTextContent('Balamban, Cebu · ₱712 M')
    expect(first).toHaveTextContent('Worth a closer look')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('opens the project that is clicked', () => {
    const onOpen = vi.fn()
    render(<ProjectList projects={projects} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: /19HH0242/ }))
    expect(onOpen).toHaveBeenCalledWith('19HH0242')
  })

  it('shows nothing for no projects', () => {
    const { container } = render(<ProjectList projects={[]} onOpen={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
