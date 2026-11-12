import { expect, it, vi } from 'vitest'
import { readLinkError } from './supabase'

const at = (hash: string, search = '') => {
  const replaceState = vi.fn()
  return {
    w: { location: { hash, search, pathname: '/watchers' }, history: { replaceState } } as never,
    replaceState,
  }
}

it('reads a link error from the address once, and takes it out', () => {
  const { w, replaceState } = at(
    '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
  )
  expect(readLinkError(w)).toBe(true)
  expect(replaceState).toHaveBeenCalledWith(null, '', '/watchers')
})

it('leaves an address without an error alone', () => {
  for (const hash of ['', '#access_token=abc&type=invite']) {
    const { w, replaceState } = at(hash)
    expect(readLinkError(w)).toBe(false)
    expect(replaceState).not.toHaveBeenCalled()
  }
})
