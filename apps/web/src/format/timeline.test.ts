import { describe, expect, it } from 'vitest'
import type { Project } from '../data'
import { gapHeight, gapText, shortDate, timeline } from './timeline'

const project = {
  status: 'Completed',
  advertisement_date: '2016-07-11',
  bid_submission_deadline: '2016-08-07',
  date_of_award: null,
  contract_effectivity_date: '2016-10-19',
  start_date: '2016-11-01',
  completion_date: '2017-02-20',
  expiry_date: '2017-05-16',
} as unknown as Project

describe('timeline', () => {
  it('lists the milestones in order, keeping missing ones in place', () => {
    const events = timeline(project)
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

  it('counts days from the previous recorded date, skipping a missing one', () => {
    const events = timeline(project)
    expect(events[1].gapDays).toBe(27) // advertised -> bids due
    expect(events[3].gapDays).toBe(73) // bids due -> effective (award date missing)
    expect(events[0].gapDays).toBeNull()
  })

  it('calls an unfinished project’s end date planned', () => {
    expect(timeline({ ...project, status: 'On-Going' })[5].label).toBe('Planned completion')
  })
})

describe('gap and date text', () => {
  it('reads naturally', () => {
    expect(gapText(1)).toBe('+1 day')
    expect(gapText(27)).toBe('+27 days')
    expect(gapText(111)).toBe('+4 months')
    expect(gapText(430)).toBe('+1 year, 2 months')
    expect(gapText(730)).toBe('+2 years')
    expect(shortDate('2016-07-11')).toBe('Jul 11, 2016')
  })

  it('draws longer gaps taller, within limits', () => {
    expect(gapHeight(null)).toBe(10)
    expect(gapHeight(100)).toBeGreaterThan(gapHeight(10))
    expect(gapHeight(5000)).toBe(64)
  })
})
