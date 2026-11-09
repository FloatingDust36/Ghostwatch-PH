import { describe, expect, it } from 'vitest'
import { evaluate, share, shareText } from './evaluation'

describe('evaluate', () => {
  it('turns the counts into shares with their counts', () => {
    const result = evaluate({
      documents: { read: 15, unreadable: 4, not_fetched: 33 },
      flags: [
        { source: 'ai', code: 'doc_wrong_type', raised: 7, held: 5, not_held: 1 },
        { source: 'ledger', code: 'budget_zero', raised: 6, held: 2, not_held: 2 },
      ],
      facts: [
        { fact: 'contract_amount', read: 9, right: 6, wrong: 0 },
        { fact: 'province', read: 9, right: 2, wrong: 1 },
      ],
    })
    expect(result.facts[0]).toEqual({
      fact: 'contract_amount',
      label: 'Contract amount',
      read: 9,
      checked: 6,
      accuracy: { value: 1, of: 6 },
    })
    expect(result.facts[1].accuracy).toEqual({ value: null, of: 3 }) // too few to say
    expect(result.flags[0]).toMatchObject({ reviewed: 6, unreviewed: 1 })
    expect(result.flags[0].precision.value).toBeCloseTo(5 / 6)
    expect(result.flags[1].precision).toEqual({ value: null, of: 4 })
    expect(result.baseline.value).toBeCloseTo(7 / 10)
    expect(result.documents.linked).toBe(52)
    expect(result.documents.notFetched.value).toBeCloseTo(33 / 52)
    expect(result.documents.abstained).toEqual({ value: 0, of: 52 })
  })

  it('says "too few" instead of a percentage over fewer than 5 checks', () => {
    expect(shareText(share(3, 4))).toBe('too few (4)')
    expect(shareText(share(9, 12))).toBe('75% (of 12)')
    expect(shareText(share(0, 0))).toBe('too few (0)')
  })
})
