import { describe, expect, it } from 'vitest'
import { checkPassword } from './password'

describe('the password rules (ADR 0036)', () => {
  it('passes a password with every kind of character', () => {
    expect(checkPassword('Bantay#2026').ok).toBe(true)
  })

  it.each([
    ['Ba#2026', 'length'], // 7 characters
    ['bantay#2026', 'capital'],
    ['BANTAY#2026', 'small'],
    ['Bantay#Watch', 'number'],
    ['Bantay2026x', 'symbol'],
  ])('says which rule %s misses (%s)', (password, missing) => {
    const { rules, ok } = checkPassword(password)
    expect(ok).toBe(false)
    expect(rules.filter((r) => !r.met).map((r) => r.id)).toEqual([missing])
  })

  it('counts the symbols Supabase counts, and not a space', () => {
    for (const symbol of '!@#$%^&*()_+-=[]{};\':"|<>?,./`~') {
      expect(checkPassword(`Bantay2026${symbol}`).ok).toBe(true)
    }
    expect(checkPassword('Bantay 2026').ok).toBe(false)
  })
})
