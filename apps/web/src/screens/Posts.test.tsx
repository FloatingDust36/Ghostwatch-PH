import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Comment } from '../api/comments'
import { CitizenPost } from './CitizenPost'
import { ProcessingPost } from './ProcessingPost'

const comments: Comment[] = [1, 2, 3].map((n) => ({
  id: `${n}`,
  target: 'report:1',
  body: `Comment ${n}`,
  published_at: `2026-12-0${n}T04:00:00Z`,
}))

const citizen = {
  report_id: 1,
  body: 'Walang ginawa dito.',
  latitude: 7,
  longitude: 125,
  place_name: 'Matalam, Cotabato',
  contract_id: '24MC0100',
  photo_paths: [],
  published_at: '2026-12-04T02:00:00Z',
}

const processing = {
  contract_id: '24MC0100',
  published_at: '2026-12-04T02:00:00Z',
  record: [
    {
      key: 'ai:1',
      title: 'Paid nothing on a completed project',
      why: 'The record says the project is completed, but the amount paid is zero.',
      fields: [{ path: 'amountPaid', value: '0' }],
    },
  ],
  photos: null,
  documents: [
    {
      doc_type: 'notice_of_award' as const,
      url: 'https://dcs.infrawatch.ph/notice_of_award/24MC0100/24mc0100.pdf',
      status: 'read' as const,
      reader: 'openrouter/test',
      red_flags: [
        {
          key: 'notice_of_award:1',
          title: 'The amount in words differs',
          why: 'The words and figures give different amounts.',
          page: 2,
          quote: 'P3,000,000.00',
          fields: [],
        },
      ],
      checked_at: '2026-12-04T00:00:00Z',
    },
  ],
}

describe('CitizenPost', () => {
  it('is by Anonymous, with the latest two comments and the rest on request', () => {
    render(<CitizenPost report={citizen} comments={comments} />)
    expect(screen.getByText(/Matalam, Cotabato/)).toBeInTheDocument()
    expect(screen.queryByText('Citizen Report')).not.toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Comments' })
    expect(within(list).getAllByText('Anonymous')).toHaveLength(2)
    expect(within(list).queryByText('Comment 1')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View All 3 Comments' }))
    expect(screen.getByText('Comment 1')).toBeInTheDocument()
  })

  it('sends a comment to the watchers without adding it to the post', async () => {
    render(<CitizenPost report={citizen} comments={[]} />)
    const post = screen.getByRole('button', { name: 'Post' })
    expect(post).toBeDisabled()
    const box = screen.getByRole('textbox', { name: 'Write a comment' })
    fireEvent.change(box, { target: { value: 'Nadaanan ko kahapon.' } })
    fireEvent.click(post)
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Sent. It appears once a watcher publishes it.',
      ),
    )
    expect(box).toHaveValue('')
    expect(screen.queryByText('Nadaanan ko kahapon.')).not.toBeInTheDocument()
  })
})

describe('ProcessingPost', () => {
  it('shows the first finding, and the rest on request', () => {
    render(<ProcessingPost report={processing} place="Cotabato" comments={[]} />)
    expect(screen.getByText('GhostWatch Processing')).toBeInTheDocument()
    expect(screen.getByText('The amount in words differs')).toBeInTheDocument()
    expect(screen.getByText('Notice of Award, Page 2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the Document' })).toHaveAttribute(
      'href',
      processing.documents[0].url,
    )
    expect(screen.queryByText('Paid nothing on a completed project')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 More Finding' }))
    expect(screen.getByText('amountPaid')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Write a comment' })).toBeInTheDocument()
  })
})
