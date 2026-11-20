import { afterEach, describe, expect, it, vi } from 'vitest'
import { readStoredTheme, resolveTheme, storeTheme, THEME_STORAGE_KEY } from './theme'

describe('resolveTheme', () => {
  it('uses a remembered choice', () => {
    expect(resolveTheme('light')).toBe('light')
    expect(resolveTheme('dark')).toBe('dark')
  })

  it('opens in the night look when nothing is remembered, or the value is corrupted', () => {
    expect(resolveTheme(null)).toBe('dark')
    expect(resolveTheme('purple')).toBe('dark')
  })
})

describe('theme storage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('remembers the choice', () => {
    storeTheme('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(readStoredTheme()).toBe('dark')
  })

  it('keeps working when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readStoredTheme()).toBeNull()
    expect(() => storeTheme('dark')).not.toThrow()
  })
})
