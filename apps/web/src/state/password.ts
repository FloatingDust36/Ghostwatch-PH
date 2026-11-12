/**
 * The watchers' password rules (ADR 0036), as Supabase Auth enforces them: at least 8 characters,
 * with a small letter, a capital letter, a number, and a symbol. The form shows them as a live
 * checklist; Supabase refuses a password that misses one, whatever the page does.
 */

// The symbols Supabase Auth counts (its "digits and symbols" requirement).
const SYMBOLS = /[!@#$%^&*()_+\-=[\]{};':"\\|<>?,./`~]/

export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
  { id: 'capital', label: 'A capital letter (A–Z)', test: (p: string) => /[A-Z]/.test(p) },
  { id: 'small', label: 'A small letter (a–z)', test: (p: string) => /[a-z]/.test(p) },
  { id: 'number', label: 'A number (0–9)', test: (p: string) => /[0-9]/.test(p) },
  { id: 'symbol', label: 'A symbol, such as ! @ # $ %', test: (p: string) => SYMBOLS.test(p) },
] as const

export function checkPassword(password: string) {
  const rules = PASSWORD_RULES.map((rule) => ({ ...rule, met: rule.test(password) }))
  return { rules, ok: rules.every((rule) => rule.met) }
}
