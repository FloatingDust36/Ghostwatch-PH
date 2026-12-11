import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SUGGESTED_QUESTIONS, TALK, useGhostTalk, type Happenings } from './talk'

const calm: Happenings = { panelOpen: false, cardOpen: false, filtering: false }
const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const hook = (initial: Happenings = calm) =>
  renderHook((h: Happenings) => useGhostTalk(h), { initialProps: initial })

describe('Ghost’s speech', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('says nothing for a moment, then always has a line up', () => {
    const { result } = hook()
    expect(result.current.line).toBeNull()
    later(TALK.firstAfter + 1)
    expect(result.current.line?.id).toBe('tip-ask')
    for (let k = 0; k < 20; k++) {
      later(TALK.every)
      expect(result.current.line).not.toBeNull()
    }
  })

  it('alternates a tip and a question to try, and the question is one it suggests', () => {
    const { result } = hook()
    const said: (string | undefined)[] = []
    later(TALK.firstAfter + 1)
    said.push(result.current.line?.question)
    for (let k = 0; k < 3; k++) {
      later(TALK.every + 1000)
      said.push(result.current.line?.question)
    }
    expect(said[0]).toBeUndefined()
    expect(SUGGESTED_QUESTIONS).toContain(said[1])
    expect(said[2]).toBeUndefined()
    expect(SUGGESTED_QUESTIONS).toContain(said[3])
  })

  it('says nothing while the panel is open, and speaks again when it closes', () => {
    const { result, rerender } = hook()
    later(TALK.firstAfter + 1)
    expect(result.current.line).not.toBeNull()
    rerender({ ...calm, panelOpen: true })
    expect(result.current.line).toBeNull()
    later(TALK.every * 3)
    expect(result.current.line).toBeNull()
    rerender(calm)
    later(TALK.firstAfter + 1)
    expect(result.current.line).not.toBeNull()
  })

  it('reacts at once to a card opening and once to a filter', () => {
    const { result, rerender } = hook()
    later(TALK.firstAfter + 1)
    rerender({ ...calm, cardOpen: true })
    expect(result.current.line?.id).toBe('card')
    rerender({ ...calm, cardOpen: false })
    rerender({ ...calm, cardOpen: true, filtering: true })
    expect(result.current.line?.id).toBe('filters')
    later(TALK.every + 1000)
    rerender({ ...calm, cardOpen: false, filtering: true })
    rerender({ ...calm, cardOpen: true, filtering: true })
    expect(result.current.line?.id).not.toBe('card') // each once a visit
  })

  it('keeps a reaction up for its full time before the next line', () => {
    const { result, rerender } = hook()
    later(TALK.firstAfter + 1)
    later(TALK.every - 2000)
    rerender({ ...calm, cardOpen: true })
    later(TALK.every - 2000)
    expect(result.current.line?.id).toBe('card')
  })

  it('points to a question after a long quiet, and a click starts the count again', () => {
    const { result } = hook()
    later(TALK.idleAfter - 1000)
    act(() => void window.dispatchEvent(new Event('pointerdown')))
    later(TALK.idleAfter - 1000)
    expect(result.current.line?.id).not.toBe('question-1')
    later(5000)
    expect(result.current.line?.id).toBe('question-1')
  })

  it('holds its line while the pointer is on it', () => {
    const { result } = hook()
    later(TALK.firstAfter + 1)
    const first = result.current.line
    act(() => result.current.holding(true))
    later(TALK.every * 3)
    expect(result.current.line).toBe(first)
    act(() => result.current.holding(false))
    later(2000)
    expect(result.current.line).not.toBe(first)
  })

  it('stays quiet for the visit once the visitor puts it away', () => {
    const { result } = hook()
    later(TALK.firstAfter + 1)
    act(() => result.current.putAway())
    expect(result.current.line).toBeNull()
    later(TALK.every * 5)
    expect(result.current.line).toBeNull()
  })
})
