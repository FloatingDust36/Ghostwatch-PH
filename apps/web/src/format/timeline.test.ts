import { describe, expect, it } from 'vitest'
import { hasRealData, realProject } from '../test/realData'
import { gapHeight, gapText, shortDate, timeline } from './timeline'

// 14K00302: completed, every date recorded except the award.
describe.skipIf(!hasRealData)('timeline, on real projects', () => {
  it('lists the milestones in order, keeping missing ones in place', async () => {
    const events = timeline((await realProject('14K00302')).project)
    expect(events.map((e) => e.label)).toEqual([
      'Advertised',
      'Bids due',
      'Awarded',
      'Contract took effect',
      'Work started',
      'Completed',
      'Contract end',
    ])
    expect(events[2]).toEqual({ label: 'Awarded', date: null, gapDays: null })
  })

  it('counts days from the previous recorded date, skipping a missing one', async () => {
    const events = timeline((await realProject('14K00302')).project)
    expect(events[1].gapDays).toBe(48) // advertised 2014-12-18 -> bids due 2015-02-04
    expect(events[3].gapDays).toBe(425) // bids due -> effective 2016-04-04 (award missing)
    expect(events[0].gapDays).toBeNull()
  })

  it('calls an unfinished project’s end date planned (15B00062, on-going)', async () => {
    const [, , , , , planned] = timeline((await realProject('15B00062')).project)
    expect(planned).toEqual({ label: 'Planned completion', date: null, gapDays: null })
  })
})

describe('gap and date text', () => {
  it('reads naturally', () => {
    expect(gapText(1)).toBe('+1 day')
    expect(gapText(27)).toBe('+27 days')
    expect(gapText(111)).toBe('+4 months')
    expect(gapText(430)).toBe('+1 year, 2 months')
    expect(gapText(730)).toBe('+2 years')
    expect(shortDate('2014-12-18')).toBe('Dec 18, 2014')
  })

  it('draws longer gaps taller, within limits', () => {
    expect(gapHeight(null)).toBe(10)
    expect(gapHeight(100)).toBeGreaterThan(gapHeight(10))
    expect(gapHeight(5000)).toBe(64)
  })
})
