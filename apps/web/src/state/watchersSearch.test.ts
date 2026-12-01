import { describe, expect, it } from 'vitest'
import { watchersSearchSchema } from './watchersSearch'

describe('the watchers page’s address', () => {
  it('keeps a tab, a report, and a project it understands', () => {
    expect(watchersSearchSchema.parse({ tab: 'team' })).toEqual({ tab: 'team' })
    expect(watchersSearchSchema.parse({ report: 12 })).toEqual({ report: 12 })
    expect(watchersSearchSchema.parse({ tab: 'projects', project: '24MC0100' })).toEqual({
      tab: 'projects',
      project: '24MC0100',
    })
  })

  it('reads a project that is all digits (the router parses it as a number)', () => {
    expect(watchersSearchSchema.parse({ project: 1234 })).toEqual({ project: '1234' })
  })

  it('drops what it does not understand instead of trusting it', () => {
    expect(
      watchersSearchSchema.parse({ tab: 'secrets', report: -3, project: '../x', other: 1 }),
    ).toEqual({})
    expect(watchersSearchSchema.parse({ report: 'abc' })).toEqual({})
  })
})
