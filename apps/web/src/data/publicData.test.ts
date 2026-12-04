// @vitest-environment node
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { hasRealData, realJson, realSource } from '../test/realData'
import { FAR_OFFSHORE, NO_PIN, RED_FLAG_CODES, type Manifest } from './format'
import { DataFormatError, openPublicData } from './publicData'

async function manifestWith(change: (m: Manifest) => void): Promise<string> {
  const manifest = await realJson<Manifest>('manifest.json')
  change(manifest)
  return JSON.stringify(manifest)
}

describe.skipIf(!hasRealData)('openPublicData, on the real snapshot', () => {
  it('loads the manifest, projects, sites, and places', async () => {
    const data = await openPublicData(realSource())
    const { projects, sites, manifest } = data
    expect(manifest.format_version).toBe(4)
    // The published files may be older than the newest red flags: theirs lead the list, in order.
    const listed = manifest.lookups.red_flags
    expect(listed.length).toBeGreaterThanOrEqual(10)
    expect(listed).toEqual(RED_FLAG_CODES.slice(0, listed.length))
    expect(projects.count).toBe(248_421)
    expect(projects.redFlags).toHaveLength(projects.count)
    expect(sites.count).toBe(284_202)
    expect(sites.water).toHaveLength(sites.count)
    expect(sites.start).toHaveLength(projects.count + 1)
    expect(sites.start[projects.count]).toBe(sites.count)
    expect(data.places.regions).toHaveLength(18)
    expect(data.places.regions[4].label).toBe('Central Luzon (Region III)')
  })

  it('agrees with the full records, row for row', async () => {
    const data = await openPublicData(realSource())
    const { projects, sites, manifest } = data
    const size = manifest.chunk_size
    const last = projects.count - 1
    // The first, a middle, and the last chunk, every record in them.
    const rows = [0, Math.floor(projects.count / 2 / size) * size, last - (last % size)]
    for (const first of rows) {
      for (let i = first; i < Math.min(first + size, projects.count); i++) {
        const project = await data.project(i)
        expect(sites.start[i + 1] - sites.start[i]).toBe(project.sites.length)
        project.sites.forEach((site, k) => {
          const row = sites.start[i] + k
          expect(sites.project[row]).toBe(i)
          expect(Number.isNaN(sites.lat[row])).toBe(site.latitude === null)
          expect(sites.water[row] === NO_PIN).toBe(site.latitude === null)
        })
        expect(manifest.lookups.category_groups[projects.categoryGroup[i]]).toBe(
          project.category_group,
        )
        expect(projects.band[i]).toBe(project.band)
        expect(manifest.lookups.statuses[projects.status[i]]).toBe(project.status)
        const bits = project.red_flags.reduce(
          (sum, f) => (sum | (1 << manifest.lookups.red_flags.indexOf(f.code))) >>> 0,
          0,
        )
        expect(projects.redFlags[i]).toBe(bits)
      }
    }
  })

  it('reads 22FC0015 as the ledger has it: pinned far offshore, counted in Camarines Norte', async () => {
    const data = await openPublicData(realSource())
    const index = (await data.indexOf('22FC0015'))!
    const project = await data.project(index)
    const row = data.sites.start[index]
    expect(data.sites.water[row]).toBe(FAR_OFFSHORE)
    expect(data.places.provinces[data.sites.province[row]].name).toBe('Camarines Norte')
    expect(project.location_method).toBe('labels')
    expect(project.red_flags.map((f) => f.code)).toEqual(['far_offshore'])
    expect(project.sites[0].water_m).toBe(280_092)
  })

  it('fetches each detail chunk once, across chunk boundaries', async () => {
    const source = realSource()
    const data = await openPublicData(source)
    const size = data.manifest.chunk_size
    await Promise.all([
      data.project(0),
      data.project(1),
      data.project(size - 1),
      data.project(size),
    ])
    const chunkLoads = source.text.mock.calls.filter(([path]) => path.startsWith('details/'))
    expect(chunkLoads.map(([path]) => path)).toEqual(['details/0000.json', 'details/0001.json'])
  })

  it('finds a project by contract ID', async () => {
    const data = await openPublicData(realSource())
    const ids = await data.ids()
    expect(ids).toHaveLength(data.projects.count)
    expect(await data.indexOf(ids[42])).toBe(42)
    expect((await data.project((await data.indexOf('24MC0100'))!)).contract_id).toBe('24MC0100')
    expect(await data.indexOf('NOT-A-PROJECT')).toBeUndefined()
  })

  it('has one description per project', async () => {
    const data = await openPublicData(realSource())
    expect(await data.descriptions()).toHaveLength(data.projects.count)
  })

  it('loads barangay borders in the same order as the barangays', async () => {
    const data = await openPublicData(realSource())
    const [barangays, outlines] = await Promise.all([data.barangays(), data.barangayOutlines()])
    expect(barangays).toHaveLength(42_001)
    expect(outlines).toHaveLength(barangays.length)
  })

  it('fetches one city’s or municipality’s full-detail border when asked, once', async () => {
    const source = realSource()
    const data = await openPublicData(source)
    const outline = await data.outline('municipality', 0)
    expect(outline?.polygons.length).toBeGreaterThan(0)
    await data.outline('municipality', 0)
    const loads = source.text.mock.calls.filter(([path]) =>
      path.startsWith('municipality-outlines/'),
    )
    expect(loads.map(([path]) => path)).toEqual(['municipality-outlines/0000.json'])
    expect(await data.outline('municipality', 9999)).toBeNull() // no such file
  })

  it('fetches a region’s and a province’s border from their own folders', async () => {
    const data = await openPublicData(realSource())
    for (const kind of ['region', 'province'] as const) {
      const outline = await data.outline(kind, 0)
      expect(outline?.polygons.length).toBeGreaterThan(0)
    }
  })

  it('takes a barangay’s full-detail border from its city’s or municipality’s file', async () => {
    const source = realSource()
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
      realSource({ 'municipality-outlines/0000.json': '{"bbox":[0,0,0,0],"polygons":[]}' }),
    )
    expect(await data.outline('barangay', 0)).toEqual((await data.barangayOutlines())![0])
  })

  it('loads the lines between places, one level at a time', async () => {
    const data = await openPublicData(realSource())
    for (const level of ['region', 'province', 'municipality', 'barangay'] as const) {
      expect((await data.borders(level))?.length).toBeGreaterThan(0)
    }
    const manifest = await manifestWith((m) => delete m.borders)
    const without = await openPublicData(realSource({ 'manifest.json': manifest }))
    expect(await without.borders('region')).toBeNull()
  })

  it('reads the descriptions in the parts the manifest lists (ADR 0032)', async () => {
    // The real descriptions, whole, from the parts (or the single file) the real manifest lists.
    const real = JSON.parse((await realSource().text('manifest.json')) as string)
    const parts: string[] = real.descriptions ?? ['descriptions.txt']
    const whole = (await Promise.all(parts.map((part) => realSource().text(part)))).join('')
    const cut = whole.indexOf('\n', whole.length >> 1) + 1
    const manifest = await manifestWith((m) => {
      m.descriptions = ['descriptions/0000.txt', 'descriptions/0001.txt']
    })
    const split = await openPublicData(
      realSource({
        'manifest.json': manifest,
        'descriptions/0000.txt': whole.slice(0, cut),
        'descriptions/0001.txt': whole.slice(cut),
      }),
    )
    const descriptions = await split.descriptions()
    expect(descriptions).toEqual(await (await openPublicData(realSource())).descriptions())
    expect(descriptions).toHaveLength(split.projects.count)
  })

  it('has no borders when the snapshot leaves them out', async () => {
    const manifest = await manifestWith((m) => delete m.barangay_outlines)
    const data = await openPublicData(realSource({ 'manifest.json': manifest }))
    expect(await data.barangayOutlines()).toBeNull()
  })

  it('rejects an index outside the data', async () => {
    const data = await openPublicData(realSource())
    await expect(data.project(-1)).rejects.toThrow(RangeError)
    await expect(data.project(data.projects.count)).rejects.toThrow(RangeError)
  })

  it('retries a chunk after a failed load', async () => {
    const source = realSource()
    const data = await openPublicData(source)
    source.text.mockRejectedValueOnce(new Error('offline'))
    await expect(data.project(0)).rejects.toThrow('offline')
    expect((await data.project(0)).contract_id).toBe((await data.ids())[0])
  })

  it('reads the gzip copies of the tables when the site has them', async () => {
    const zipped: Record<string, ArrayBuffer> = {}
    for (const file of ['projects.bin', 'sites.bin']) {
      const raw = await realSource().bytes(file)
      const packed = gzipSync(new Uint8Array(raw))
      zipped[`${file}.gz`] = packed.buffer.slice(
        packed.byteOffset,
        packed.byteOffset + packed.byteLength,
      ) as ArrayBuffer
    }
    const source = realSource(zipped)
    const data = await openPublicData(source)
    const plain = await openPublicData(realSource())
    expect(source.bytes).toHaveBeenCalledWith('sites.bin.gz')
    expect(source.bytes).not.toHaveBeenCalledWith('sites.bin')
    expect(Array.from(data.sites.lat.slice(0, 50))).toEqual(
      Array.from(plain.sites.lat.slice(0, 50)),
    )
    expect(data.projects.count).toBe(plain.projects.count)
  })

  it('refuses a truncated projects or sites file', async () => {
    for (const file of ['projects.bin', 'sites.bin']) {
      const source = realSource({ [file]: new ArrayBuffer(16) })
      await expect(openPublicData(source)).rejects.toThrow(DataFormatError)
    }
  })

  it('refuses another data format, saying which it reads', async () => {
    const manifest = await manifestWith((m) => (m.format_version = 2))
    await expect(openPublicData(realSource({ 'manifest.json': manifest }))).rejects.toThrow(
      'This app reads data format 4; the data is format 2.',
    )
  })
})
