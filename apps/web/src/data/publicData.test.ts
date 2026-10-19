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
  it('loads the manifest, projects, sites, and places', async () => {
    const data = await openPublicData(fixtureSource())
    const { projects, sites, manifest } = data
    expect(manifest.kind).toBe('mock')
    expect(projects.count).toBe(manifest.counts.projects)
    expect(projects.band).toHaveLength(projects.count)
    expect(sites.count).toBe(manifest.counts.sites)
    expect(sites.lng).toHaveLength(sites.count)
    expect(sites.start).toHaveLength(projects.count + 1)
    expect(sites.start[projects.count]).toBe(sites.count)
    expect(data.places.municipalities.length).toBeGreaterThan(0)
    expect(data.places.regions.map((r) => r.label)).toEqual([
      'National Capital Region (NCR)',
      'Central Luzon (Region III)',
    ])
  })

  it('agrees with the full records, row for row', async () => {
    const data = await openPublicData(fixtureSource())
    const { projects, sites, manifest } = data
    for (let i = 0; i < projects.count; i++) {
      const project = await data.project(i)
      expect(sites.start[i + 1] - sites.start[i]).toBe(project.sites.length)
      project.sites.forEach((site, k) => {
        const row = sites.start[i] + k
        expect(sites.project[row]).toBe(i)
        expect(Number.isNaN(sites.lat[row])).toBe(site.latitude === null)
      })
      expect(manifest.lookups.category_groups[projects.categoryGroup[i]]).toBe(
        project.category_group,
      )
      if (project.risk) {
        expect(projects.band[i]).toBe(project.risk.band)
        const bits = project.risk.signals.reduce(
          (sum, s) => sum | (1 << manifest.lookups.signals.indexOf(s.code)),
          0,
        )
        expect(projects.signals[i]).toBe(bits)
      } else {
        expect(projects.band[i]).toBe(NOT_SCORED)
      }
    }
  })

  it('fetches each detail chunk once, across chunk boundaries', async () => {
    const source = fixtureSource()
    const data = await openPublicData(source)
    const size = data.manifest.chunk_size
    await Promise.all([data.project(0), data.project(1), data.project(size - 1)])
    const last = await data.project(data.projects.count - 1)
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
    expect(await data.descriptions()).toHaveLength(data.projects.count)
  })

  it('loads barangay borders in the same order as the barangays', async () => {
    const data = await openPublicData(fixtureSource())
    const [barangays, outlines] = await Promise.all([data.barangays(), data.barangayOutlines()])
    expect(outlines).toHaveLength(barangays.length)
  })

  it('fetches one city’s or municipality’s full-detail border when asked, once', async () => {
    const source = fixtureSource()
    const data = await openPublicData(source)
    const outline = await data.outline('municipality', 0)
    expect(outline?.polygons.length).toBeGreaterThan(0)
    await data.outline('municipality', 0)
    const loads = source.text.mock.calls.filter(([path]) =>
      path.startsWith('municipality-outlines/'),
    )
    expect(loads.map(([path]) => path)).toEqual(['municipality-outlines/0000.json'])
    expect(await data.outline('municipality', 999)).toBeNull() // no such file
  })

  it('fetches a region’s and a province’s border from their own folders', async () => {
    const data = await openPublicData(fixtureSource())
    for (const kind of ['region', 'province'] as const) {
      const outline = await data.outline(kind, 0)
      expect(outline?.polygons.length).toBeGreaterThan(0)
    }
  })

  it('takes a barangay’s full-detail border from its city’s or municipality’s file', async () => {
    const source = fixtureSource()
    const data = await openPublicData(source)
    const barangays = await data.barangays()
    const index = 4
    const outline = await data.outline('barangay', index)
    const [west, south, east, north] = outline!.bbox
    const [lng, lat] = barangays[index].center
    expect(west <= lng && lng <= east && south <= lat && lat <= north).toBe(true)
    const file = `municipality-outlines/${String(barangays[index].municipality).padStart(4, '0')}.json`
    expect(source.text.mock.calls.map(([path]) => path)).toContain(file)
  })

  it('falls back to the simplified border for a barangay with no full-detail one', async () => {
    const data = await openPublicData(
      fixtureSource({ 'municipality-outlines/0000.json': '{"bbox":[0,0,0,0],"polygons":[]}' }),
    )
    expect(await data.outline('barangay', 0)).toEqual((await data.barangayOutlines())![0])
  })

  it('loads the lines between places, one level at a time', async () => {
    const data = await openPublicData(fixtureSource())
    for (const level of ['region', 'province', 'municipality', 'barangay'] as const) {
      expect(Array.isArray(await data.borders(level))).toBe(true)
    }
    const manifest = await manifestWith((m) => delete m.borders)
    const without = await openPublicData(fixtureSource({ 'manifest.json': manifest }))
    expect(await without.borders('region')).toBeNull()
  })

  it('has no borders when the snapshot leaves them out', async () => {
    const manifest = await manifestWith((m) => delete m.barangay_outlines)
    const data = await openPublicData(fixtureSource({ 'manifest.json': manifest }))
    expect(await data.barangayOutlines()).toBeNull()
  })

  it('rejects an index outside the data', async () => {
    const data = await openPublicData(fixtureSource())
    await expect(data.project(-1)).rejects.toThrow(RangeError)
    await expect(data.project(data.projects.count)).rejects.toThrow(RangeError)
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

  it('refuses a truncated projects or sites file', async () => {
    for (const file of ['projects.bin', 'sites.bin']) {
      const source = fixtureSource({ [file]: new ArrayBuffer(16) })
      await expect(openPublicData(source)).rejects.toThrow(DataFormatError)
    }
  })

  it('refuses the old format, saying which it reads', async () => {
    const manifest = await manifestWith((m) => (m.format_version = 1))
    await expect(openPublicData(fixtureSource({ 'manifest.json': manifest }))).rejects.toThrow(
      'This app reads data format 2; the data is format 1.',
    )
  })
})
