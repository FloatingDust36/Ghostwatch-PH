import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { gather } from '../api/processing'
import { KeptPage } from './KeptPage'

describe('KeptPage', () => {
  it('asks for the page of the kept copy, counting from 0 there, and marks the passage on it', () => {
    render(
      <KeptPage
        contractId="24MC0100"
        docType="notice_of_award"
        page={2}
        marks={[[0.1, 0.2, 0.6, 0.25]]}
      />,
    )
    const page = screen.getByRole('img', { name: /Page 2 of the document/ })
    expect(page.getAttribute('src')).toMatch(/\/documents\/24MC0100\/notice_of_award\/pages\/1$/)
    expect(screen.queryByTestId('passage')).toBeNull() // nothing is marked on a page not shown yet
    fireEvent.load(page)
    const mark = screen.getByTestId('passage')
    expect(mark.style.left).toBe('10%')
    expect(mark.style.width).toBe('50%')
  })

  it('says so, and keeps the link, when the page cannot be loaded', () => {
    render(<KeptPage contractId="24MC0100" docType="notice_of_award" page={1} />)
    fireEvent.error(screen.getByRole('img'))
    expect(screen.getByRole('alert')).toHaveTextContent('The page couldn’t load')
  })
})

describe('gather', () => {
  const published = [
    { contract_id: 'A1', published_at: '2026-12-08', ai_review: null, photo_review: null },
  ]
  const finding = {
    contract_id: 'A1',
    doc_type: 'notice_of_award' as const,
    url: 'https://x/a.pdf',
    status: 'read' as const,
    reader: null,
    checked_at: '',
    red_flags: [{ key: 'noa:1', title: 'T', why: 'W', page: 1, quote: null, fields: [] }],
  }

  it('marks a document that has a kept copy', () => {
    const [report] = gather(
      published,
      [finding],
      [{ contract_id: 'A1', doc_type: 'notice_of_award' }],
    )
    expect(report.documents[0].copy).toBe(true)
    const [without] = gather(published, [finding])
    expect(without.documents[0].copy).toBe(false)
  })
})
