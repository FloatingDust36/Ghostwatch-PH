import { describe, expect, it } from 'vitest'
import {
  canRetry,
  changesOf,
  itemsOf,
  plainName,
  plainSummary,
  stageFromDoing,
  stageOf,
  STAGE_PLAN,
  took,
} from './stepWords'

describe('the stages', () => {
  it('are the five a run goes through, in order', () => {
    expect(STAGE_PLAN.map((s) => s.key)).toEqual([
      'record',
      'ai',
      'satellite',
      'documents',
      'draft',
    ])
  })

  it('puts each recorded step in its stage, under a plain name', () => {
    expect(stageOf('Place the sites')).toBe('record')
    expect(stageOf('AI review of the record')).toBe('ai')
    expect(stageOf('Read the notice of award')).toBe('documents')
    expect(stageOf('Prepare the card')).toBe('draft')
    expect(plainName('Read the record')).toBe('Compare with the map')
    expect(plainName('Read the notice to proceed')).toBe('Notice to proceed')
    expect(plainName('Something new')).toBe('Something new')
  })
})

describe('stageFromDoing', () => {
  it('names the stage from what the page is doing now', () => {
    expect(stageFromDoing('checking the record')).toBe('record')
    expect(stageFromDoing('the AI is reviewing the whole record')).toBe('ai')
    expect(stageFromDoing('comparing satellite pictures of the site')).toBe('satellite')
    expect(stageFromDoing('fetching the notice of award')).toBe('documents')
    expect(stageFromDoing('reading the contract agreement, page 3 of 4')).toBe('documents')
    expect(stageFromDoing('asking the AI about the advertisement')).toBe('documents')
    expect(stageFromDoing('preparing the card')).toBe('draft')
    expect(stageFromDoing(null)).toBeNull()
  })
})

describe('plainSummary', () => {
  it('takes the model out of the way', () => {
    expect(plainSummary('5 things to look at, by groq/openai/gpt-oss-120b: One; Two')).toBe(
      '5 things to look at: One; Two',
    )
    expect(plainSummary('Agrees; read from its link (OCR in the browser) by gpt-oss-120b')).toBe(
      'Agrees; read from its link (OCR in the browser)',
    )
    expect(
      plainSummary('A change is visible: x (pictures from 2024-06-19 and 2025-09-02, by groq/m)'),
    ).toBe('A change is visible: x (pictures from 2024-06-19 and 2025-09-02)')
  })

  it('writes flag codes in words, and leaves other words alone', () => {
    expect(plainSummary('1 difference (doc_wrong_type)')).toBe(
      '1 difference (Not the document its link says)',
    )
    expect(plainSummary('6 red flags: location_mismatch')).toBe(
      '6 red flags: Location labels disagree',
    )
    expect(plainSummary('the free_form thing')).toBe('the free_form thing')
  })
})

describe('itemsOf', () => {
  it('splits the AI review into its headline and its things to look at', () => {
    expect(itemsOf('2 things to look at: Award differs; Dates odd')).toEqual({
      headline: '2 things to look at',
      items: ['Award differs', 'Dates odd'],
    })
    expect(itemsOf('1 thing to look at: Only one')).toEqual({
      headline: '1 thing to look at',
      items: ['Only one'],
    })
    expect(itemsOf('No red flags')).toBeNull()
  })
})

describe('canRetry', () => {
  it('is for a skipped step that was busy or unanswered, not one with nothing to do', () => {
    expect(
      canRetry(
        'skipped',
        'Skipped: none of the free vision models gave an answer; run again later',
      ),
    ).toBe(true)
    expect(canRetry('skipped', "Skipped: the Planetary Computer didn't answer (ReadTimeout)")).toBe(
      true,
    )
    expect(canRetry('skipped', 'No link in the record')).toBe(false)
    expect(canRetry('done', 'Skipped: none gave an answer')).toBe(false)
  })
})

describe('took', () => {
  it('says how long a step took', () => {
    expect(took('2026-11-30T10:00:00Z', '2026-11-30T10:00:12Z')).toBe('12 s')
    expect(took('2026-11-30T10:00:00Z', '2026-11-30T10:03:00Z')).toBe('3 min')
    expect(took('2026-11-30T10:00:00Z', '2026-11-30T10:00:00Z')).toBe('')
    expect(took(null, '2026-11-30T10:00:00Z')).toBe('')
  })
})

describe('a changed project’s first step', () => {
  it('lists the changes exactly as recorded', () => {
    const changes = ['location: 7.2546019, 124.998024 → 7.32358977777778, 125.207496638889']
    expect(changesOf({ comparison: 'changed', changes })?.items).toEqual(changes)
    expect(changesOf({ comparison: 'new', changes: ['New to the map'] })).toBeNull()
    expect(changesOf({ red_flags: [] })).toBeNull()
  })
})
