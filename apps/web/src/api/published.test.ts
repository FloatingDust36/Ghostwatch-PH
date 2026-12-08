import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE, publishedProjects } from './published'

const read = vi.fn()
const since = vi.fn()
const chain = {
  gt: (column: string, value: string) => {
    since(column, value)
    return chain
  },
  order: () => ({ range: (from: number, to: number) => read(from, to) }),
}
vi.mock('./supabase', () => ({
  supabase: () => ({ from: () => ({ select: () => ({ not: () => chain }) }) }),
}))

const rows = (n: number, start = 0) =>
  Array.from({ length: n }, (_, i) => ({ contract_id: `P${start + i}`, entry: {} }))

describe('publishedProjects', () => {
  beforeEach(() => {
    read.mockReset()
    since.mockReset()
  })

  it('reads every page until one comes back short', async () => {
    read
      .mockResolvedValueOnce({ data: rows(PAGE), error: null })
      .mockResolvedValueOnce({ data: rows(PAGE, PAGE), error: null })
      .mockResolvedValueOnce({ data: rows(3, 2 * PAGE), error: null })
    const all = await publishedProjects()
    expect(all).toHaveLength(2 * PAGE + 3)
    expect(read.mock.calls).toEqual([
      [0, PAGE - 1],
      [PAGE, 2 * PAGE - 1],
      [2 * PAGE, 3 * PAGE - 1],
    ])
  })

  it('asks once more after a page that is exactly full, and stops at an empty one', async () => {
    read
      .mockResolvedValueOnce({ data: rows(PAGE), error: null })
      .mockResolvedValueOnce({ data: [], error: null })
    expect(await publishedProjects()).toHaveLength(PAGE)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('shows the map’s files alone when a page fails, rather than a part of the projects', async () => {
    read
      .mockResolvedValueOnce({ data: rows(PAGE), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'down' } })
    expect(await publishedProjects()).toEqual([])
    read.mockReset()
    read.mockRejectedValueOnce(new Error('offline'))
    expect(await publishedProjects()).toEqual([])
  })

  it('reads only what was published after the last build', async () => {
    read.mockResolvedValueOnce({ data: rows(2), error: null })
    expect(await publishedProjects('2026-12-08T10:00:00+00:00')).toHaveLength(2)
    expect(since).toHaveBeenCalledWith('published_at', '2026-12-08T10:00:00+00:00')
    await publishedProjects()
    expect(since).toHaveBeenCalledTimes(1)
  })
})
