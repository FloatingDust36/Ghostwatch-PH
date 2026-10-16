import { describe, expect, it } from 'vitest'
import type { Signal } from '../data'
import { explainSignal } from './signals'

const ACCUSING = /fraud|corrupt|suspicious|stole|illegal|anomal|ghost|guilty|scam/i

const all: Signal[] = [
  { code: 'few_bidders', bidders: 1 },
  { code: 'near_ceiling', award_to_abc: 0.9971 },
  {
    code: 'fast_finish',
    days: 31,
    peer_median_days: 182,
    peers: 'Flood Control and Drainage, Region III',
  },
  { code: 'near_duplicate', similar_to: 'MOCK-004512', similarity: 0.93 },
  { code: 'concentration', share: 0.41, area: 'Bulacan 1st DEO', period: '2021–2024' },
  {
    code: 'doc_mismatch',
    field: 'award_amount',
    record_value: 9_600_000,
    document_value: 9_100_000,
    document: 'notice_of_award',
  },
]

describe('explainSignal', () => {
  it('says what was noticed, with its numbers', () => {
    expect(all.map((s) => explainSignal(s).title)).toEqual([
      'Only 1 company bid',
      'Awarded at 99.7% of the maximum allowed price',
      'Marked complete 31 days after work began',
      'Its description is 93% the same as another project’s',
      'This contractor won 41% of contracts in its area',
      'The notice of award says ₱9.1M; the record says ₱9.6M',
    ])
  })

  it('names the peers a duration is compared with', () => {
    expect(explainSignal(all[2]).detail).toContain('Flood Control and Drainage, Region III')
    expect(explainSignal(all[2]).detail).toContain('182 days')
  })

  it('explains terms people may not know', () => {
    expect(explainSignal(all[1]).detail).toContain('approved budget ceiling (ABC)')
  })

  it('points to the related project for a near-duplicate', () => {
    expect(explainSignal(all[3]).related).toBe('MOCK-004512')
  })

  it('never uses accusing words', () => {
    for (const signal of all) {
      const { title, detail } = explainSignal(signal)
      expect(`${title} ${detail}`).not.toMatch(ACCUSING)
    }
  })

  it('handles two bidders', () => {
    expect(explainSignal({ code: 'few_bidders', bidders: 2 }).title).toBe('Only 2 companies bid')
  })
})
