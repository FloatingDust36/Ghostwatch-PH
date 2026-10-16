// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { NOT_SCORED, type Manifest } from './format'
import { DataFormatError, openPublicData, type DataSource } from './publicData'

// Written by the pipeline (ghostwatch_pipeline.mock.fixture); a pipeline test keeps it current.
const FIXTURE = fileURLToPath(new URL('./__fixtures__/snapshot/', import.meta.url))

function fixtureSource(overrides: Partial<Record<string, string | ArrayBuffer>> = {}) {
  const source = {
    text: vi.fn(async (path: string) => {
      const override = overrides[path]
      return typeof override === 'string' ? override : readFile(FIXTURE + path, 'utf8')
    }),
    bytes: vi.fn(async (path: string) => {
      const override = overrides[path]
      if (override instanceof ArrayBuffer) return override
      const file = await readFile(FIXTURE + path)
      return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
    }),
  } satisfies DataSource
  return source
}

async function manifestWith(change: (m: Manifest) => void): Promise<string> {
  const manifest = JSON.parse(await readFile(FIXTURE + 'manifest.json', 'utf8')) as Manifest
  change(manifest)
  return JSON.stringify(manifest)
}

describe('openPublicData', () => {
  it('loads the manifest, points, and places', async () => {
    const data = await openPublicData(fixtureSource())
    expect(data.manifest.kind).toBe('mock')
    expect(data.points.count).toBe(data.manifest.counts.projects)
    expect(data.points.lng).toHaveLength(data.points.count)
    expect(data.points.band).toHaveLength(data.points.count)
    expect(data.places.municipalities.length).toBeGreaterThan(0)
  })

  it('agrees with the full records, row for row', async () => {
    const data = await openPublicData(fixtureSource())
    const { points, manifest } = data
    for (let i = 0; i < points.count; i++) {
      const project = await data.project(i)
      expect(Number.isNaN(points.lat[i])).toBe(project.latitude === null)
      expect(manifest.lookups.category_groups[points.categoryGroup[i]]).toBe(project.category_group)
      if (project.risk) {
        expect(points.band[i]).toBe(project.risk.band)
        const bits = project.risk.signals.reduce(
          (sum, s) => sum | (1 << manifest.lookups.signals.indexOf(s.code)),
          0,
        )
        expect(points.signals[i]).toBe(bits)
      } else {
        expect(points.band[i]).toBe(NOT_SCORED)
      }
    }
  })

  it('fetches each detail chunk once, across chunk boundaries', async () => {
    const source = fixtureSource()
    const data = await openPublicData(source)
    const size = data.manifest.chunk_size
    await Promise.all([data.project(0), data.project(1), data.project(size - 1)])
    const last = await data.project(data.points.count - 1)
    expect(last.contract_id).toBe((await data.ids()).at(-1))
    const chunkLoads = source.text.mock.calls.filter(([path]) => path.startsWith('details/'))
    expect(chunkLoads.map(([path]) => path)).toEqual(['details/0000.json', 'details/0001.json'])
  })

  it('finds a project by contract ID', async () => {
    const data = await openPublicData(fixtureSource())
    const ids = await data.ids()
    expect(await data.indexOf(ids[42])).toBe(42)
    expect(await data.indexOf('NOT-A-PROJECT')).toBeUndefined()
  })

  it('has one description per project', async () => {
    const data = await openPublicData(fixtureSource())
    expect(await data.descriptions()).toHaveLength(data.points.count)
  })

  it('loads barangay borders in the same order as the barangays', async () => {
    const data = await openPublicData(fixtureSource())
    const [barangays, outlines] = await Promise.all([data.barangays(), data.barangayOutlines()])
    expect(outlines).toHaveLength(barangays.length)
  })

  it('has no borders when the snapshot leaves them out', async () => {
    const manifest = await manifestWith((m) => delete m.barangay_outlines)
    const data = await openPublicData(fixtureSource({ 'manifest.json': manifest }))
    expect(await data.barangayOutlines()).toBeNull()
  })

  it('rejects an index outside the data', async () => {
    const data = await openPublicData(fixtureSource())
    await expect(data.project(-1)).rejects.toThrow(RangeError)
    await expect(data.project(data.points.count)).rejects.toThrow(RangeError)
  })

  it('retries a chunk after a failed load', async () => {
    const source = fixtureSource()
    const data = await openPublicData(source)
    source.text.mockRejectedValueOnce(new Error('offline'))
    await expect(data.project(0)).rejects.toThrow('offline')
    expect((await data.project(0)).contract_id).toBe('MOCK-000001')
  })

  it('refuses a data format it does not know', async () => {
    const manifest = await manifestWith((m) => (m.format_version = 99))
    await expect(openPublicData(fixtureSource({ 'manifest.json': manifest }))).rejects.toThrow(
      DataFormatError,
    )
  })

  it('refuses a truncated points file', async () => {
    const source = fixtureSource({ 'points.bin': new ArrayBuffer(16) })
    await expect(openPublicData(source)).rejects.toThrow(DataFormatError)
  })
})
