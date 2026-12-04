import { describe, expect, it } from 'vitest'
import { findingCount, gather, type DocumentRow } from './processing'

const document = (doc_type: DocumentRow['doc_type'], titles: string[]): DocumentRow => ({
  contract_id: 'A',
  doc_type,
  url: 'https://dcs.infrawatch.ph/x.pdf',
  status: 'read',
  reader: 'openrouter/x',
  red_flags: titles.map((title, k) => ({
    key: `${doc_type}:${k + 1}`,
    title,
    why: 'Why.',
    page: 1,
    quote: null,
    fields: [],
  })),
  checked_at: '2026-12-04T00:00:00Z',
})

const photo_review = {
  photos: [],
  findings: [{ key: 'photo:1', title: 'A signboard', why: 'It differs.', photos: [1] }],
  model: 'openrouter/x',
}

describe('gather', () => {
  it('puts each project’s accepted findings together, notice of award first', () => {
    const [report] = gather(
      [{ contract_id: 'A', published_at: '2026-12-04', ai_review: null, photo_review }],
      [
        document('contract_agreement', ['Blank date']),
        document('notice_of_award', ['Two amounts']),
        document('advertisement', []),
      ],
    )
    expect(report.documents.map((d) => d.doc_type)).toEqual([
      'notice_of_award',
      'contract_agreement',
    ])
    expect(findingCount(report)).toBe(3)
  })

  it('leaves out a finding published in an earlier shape, with nothing to show', () => {
    const old = { ...document('contract_agreement', []), red_flags: [{ code: 'doc_unreadable' }] }
    expect(
      gather(
        [{ contract_id: 'A', published_at: '2026-12-04', ai_review: null, photo_review: null }],
        [old as unknown as DocumentRow],
      ),
    ).toEqual([])
  })

  it('leaves out a project with nothing accepted', () => {
    expect(
      gather(
        [
          {
            contract_id: 'A',
            published_at: '2026-12-04',
            ai_review: [],
            photo_review: { ...photo_review, findings: [] },
          },
        ],
        [document('contract_agreement', [])],
      ),
    ).toEqual([])
  })
})
