import { afterEach, describe, expect, it, vi } from 'vitest'
import { markWelcomeDone, shouldShowWelcome } from './welcome'

describe('shouldShowWelcome', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('shows once a visit: not again once answered in it', () => {
    expect(shouldShowWelcome(false)).toBe(true)
    markWelcomeDone()
    expect(shouldShowWelcome(false)).toBe(false)
  })

  it('does not show when a shared link says where to look', () => {
    expect(shouldShowWelcome(true)).toBe(false)
  })

  it('still works when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(shouldShowWelcome(false)).toBe(true)
    expect(() => markWelcomeDone()).not.toThrow()
  })
})
