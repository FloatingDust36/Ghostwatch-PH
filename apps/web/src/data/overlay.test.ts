import { describe, expect, it, vi } from 'vitest'
import { loadOverlay, overlaySource } from './overlay'
import type { DataSource } from './publicData'

const source = (name: string): DataSource => ({
  text: async (path) => `${name}:${path}`,
  bytes: async () => new ArrayBuffer(0),
})

describe('overlaySource', () => {
  const read = overlaySource(source('map'), source('build'), ['manifest.json', 'projects.bin'])

  it('reads a rewritten file from the build and every other from the map', async () => {
    expect(await read.text('manifest.json')).toBe('build:manifest.json')
    expect(await read.text('places.json')).toBe('map:places.json')
    expect(await read.text('details/0001.json')).toBe('map:details/0001.json')
  })

  it('does not hand out the old gzip copy of a table the build rewrote', async () => {
    await expect(read.bytes('projects.bin.gz')).rejects.toThrow('older than the build')
    await expect(read.bytes('sites.bin.gz')).resolves.toBeInstanceOf(ArrayBuffer)
  })
})

describe('loadOverlay', () => {
  const answer = (body: unknown, ok = true) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 404 }))

  it('reads the list of files and the time of the build', async () => {
    const overlay = { built_at: '2026-12-08T10:00:00+00:00', files: ['ids.txt'] }
    expect(await loadOverlay('https://x/map', answer(overlay))).toEqual(overlay)
  })

  it('is null when there is no build, no address, or Storage cannot be reached', async () => {
    expect(await loadOverlay('https://x/map', answer({}, false))).toBeNull()
    expect(await loadOverlay('https://x/map', answer({ nothing: true }))).toBeNull()
    expect(await loadOverlay(null)).toBeNull()
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await loadOverlay('https://x/map', offline)).toBeNull()
  })
})
