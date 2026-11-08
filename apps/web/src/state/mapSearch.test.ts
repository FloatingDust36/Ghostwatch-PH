import { describe, expect, it } from 'vitest'
import { mapSearchSchema } from './mapSearch'

const parse = (input: Record<string, unknown>) => mapSearchSchema.parse(input)

describe('mapSearchSchema', () => {
  it('keeps valid values', () => {
    expect(
      parse({ lat: 14.85, lng: 120.81, zoom: 13, pitch: 55, bearing: -18, project: '22FC0015' }),
    ).toEqual({ lat: 14.85, lng: 120.81, zoom: 13, pitch: 55, bearing: -18, project: '22FC0015' })
  })

  it('accepts an empty URL', () => {
    expect(parse({})).toEqual({})
  })

  it('drops values that are not numbers', () => {
    expect(parse({ zoom: 'banana', lat: null }).zoom).toBeUndefined()
  })

  it('drops out-of-range values but keeps the rest', () => {
    const result = parse({ lat: 91, lng: 120.81, zoom: 99, pitch: 90 })
    expect(result).toEqual({ lng: 120.81 })
  })

  it('accepts a project ID that arrived as a number', () => {
    expect(parse({ project: 24000004 }).project).toBe('24000004')
  })

  it('drops a project ID with unexpected characters', () => {
    expect(parse({ project: '<script>' }).project).toBeUndefined()
    expect(parse({ project: 'x'.repeat(41) }).project).toBeUndefined()
  })

  it('keeps filter words and drops anything else in their place', () => {
    expect(parse({ category: 'roads,bridges', band: 'worth-a-closer-look' })).toEqual({
      category: 'roads,bridges',
      band: 'worth-a-closer-look',
    })
    expect(parse({ region: '<script>' }).region).toBeUndefined()
    expect(parse({ flag: 42 }).flag).toBeUndefined()
    expect(parse({ flag: 'far-offshore' }).flag).toBe('far-offshore')
  })

  it('drops unknown keys', () => {
    expect(parse({ zoom: 5, utm_source: 'x' })).toEqual({ zoom: 5 })
  })
})
