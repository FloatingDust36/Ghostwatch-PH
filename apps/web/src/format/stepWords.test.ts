import { describe, expect, it } from 'vitest'
import {
  canRetry,
  listOf,
  plainName,
  plainSummary,
  stageFromDoing,
  stageOf,
  STAGE_PLAN,
  took,
} from './stepWords'

describe('the stages', () => {
  it('are the five a run goes through, in order', () => {
    expect(STAGE_PLAN.map((s) => s.key)).toEqual(['record', 'ai', 'photos', 'documents', 'draft'])
  })

  it('puts each recorded step in its stage, under a plain name', () => {
    expect(stageOf('Place the sites')).toBe('record')
    expect(stageOf('AI review of the record')).toBe('ai')
    expect(stageOf('Read the notice of award')).toBe('documents')
    expect(stageOf('Prepare the card')).toBe('draft')
    expect(plainName('Read the record')).toBe('Compare with the Map')
    expect(plainName('Read the notice to proceed')).toBe('Notice to Proceed')
    expect(plainName('Something new')).toBe('Something new')
  })
})

describe('stageFromDoing', () => {
  it('names the stage from what the page is doing now', () => {
    expect(stageFromDoing('checking the record')).toBe('record')
    expect(stageFromDoing('the AI is reviewing the whole record')).toBe('ai')
    expect(stageFromDoing('loading photo 1 of 4')).toBe('photos')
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
    expect(plainSummary('Nothing wrong seen in 3 photos, by openrouter/nvidia/x-vl:free')).toBe(
      'Nothing wrong seen in 3 photos',
    )
    expect(plainSummary('1 thing to look at in 3 photos, by openrouter/a/b:free: One')).toBe(
      '1 thing to look at in 3 photos: One',
    )
  })

  it('writes flag codes in words, and leaves other words alone', () => {
    expect(plainSummary('2 red flags: few_bidders, no_photos')).toBe(
      '2 red flags: Only one bidder, No site photos',
    )
    expect(plainSummary('6 red flags: location_mismatch')).toBe(
      '6 red flags: Location labels disagree',
    )
    expect(plainSummary('the free_form thing')).toBe('the free_form thing')
  })
})

describe('listOf', () => {
  it('lists the AI’s findings under the summary’s headline, whichever step found them', () => {
    const findings = [{ title: 'Award differs' }, { title: 'Dates odd; or so' }]
    expect(
      listOf('2 things to look at, by groq/m: Award differs; Dates odd', { findings }),
    ).toEqual({ headline: '2 things to look at', items: ['Award differs', 'Dates odd; or so'] })
    expect(
      listOf('2 things to look at in 3 photos, by openrouter/a/b:free: Award', { findings })
        ?.headline,
    ).toBe('2 things to look at in 3 photos')
    expect(
      listOf('2 things to look at in 4 pages; read from its link (its text) by a/b:free: Aw', {
        status: 'read',
        red_flags: findings,
      })?.headline,
    ).toBe('2 things to look at in 4 pages; read from its link (its text)')
  })

  it('lists each kind of red flag once', () => {
    const red_flags = [{ code: 'few_bidders' }, { code: 'no_photos' }, { code: 'no_photos' }]
    expect(listOf('3 red flags: few_bidders, no_photos', { red_flags })).toEqual({
      headline: '3 red flags',
      items: ['Only one bidder', 'No site photos'],
    })
  })

  it('lists a changed project’s changes exactly as recorded', () => {
    const changes = ['location: 7.2546019, 124.998024 → 7.32358977777778, 125.207496638889']
    expect(listOf('Changed', { comparison: 'changed', changes })?.items).toEqual(changes)
    expect(listOf('A project not on the map', { comparison: 'new', changes })).toBeNull()
  })

  it('leaves a step with nothing to list as its summary', () => {
    expect(listOf('No red flags', { red_flags: [] })).toBeNull()
    expect(listOf('No link in the record', {})).toBeNull()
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
