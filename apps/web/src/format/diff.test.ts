import { describe, expect, it } from 'vitest'
import { fold, lineDiff, linesOf } from './diff'

describe('linesOf', () => {
  it('writes a plain value on one line and a list as indented JSON', () => {
    expect(linesOf('Ongoing')).toEqual(['Ongoing'])
    expect(linesOf(12.5)).toEqual(['12.5'])
    expect(linesOf(null)).toEqual(['none'])
    expect(linesOf('')).toEqual(['(empty)'])
    expect(linesOf([{ a: 1 }])).toEqual(['[', '  {', '    "a": 1', '  }', ']'])
  })
})

describe('lineDiff', () => {
  it('marks what only the map has, what only DPWH has, and what both have', () => {
    expect(lineDiff(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'x' },
      { kind: 'same', text: 'c' },
    ])
  })

  it('finds an added line in the middle without marking the rest changed', () => {
    const marks = lineDiff(['{', '"a": 1', '}'], ['{', '"a": 1', '"b": 2', '}']).map((l) => l.kind)
    expect(marks).toEqual(['same', 'same', 'add', 'same'])
  })

  it('handles an empty side', () => {
    expect(lineDiff([], ['x'])).toEqual([{ kind: 'add', text: 'x' }])
    expect(lineDiff(['x'], [])).toEqual([{ kind: 'del', text: 'x' }])
  })
})

describe('fold', () => {
  it('keeps the lines around a change and folds the long unchanged runs', () => {
    const same = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ kind: 'same' as const, text: `s${i}` }))
    const folded = fold([...same(6), { kind: 'add', text: 'new' }, ...same(6)], 2)
    expect(folded.map((l) => l.kind)).toEqual([
      'fold',
      'same',
      'same',
      'add',
      'same',
      'same',
      'fold',
    ])
    expect(folded[0]).toEqual({ kind: 'fold', count: 4 })
  })

  it('folds nothing when everything is near a change', () => {
    expect(fold(lineDiff(['a', 'b'], ['a', 'c'])).some((l) => l.kind === 'fold')).toBe(false)
  })
})
