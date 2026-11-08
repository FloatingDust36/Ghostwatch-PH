/**
 * The real public data for tests (ADR 0025): the newest snapshot the pipeline published into
 * data/public/vN/ on this computer. Tests that use it are skipped where it is absent:
 * `describe.skipIf(!hasRealData)`.
 */
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { openPublicData, type DataSource, type Project, type PublicData } from '../data'
import { BarangayIndex, type PlaceLookup } from '../map/places'

// Tests run from apps/web (Vitest's root), in Node and in the browser-like environment alike.
const PUBLIC = resolve(process.cwd(), '../../data/public') + '/'

function newest(): string | undefined {
  if (!existsSync(PUBLIC)) return undefined
  return readdirSync(PUBLIC)
    .filter((name) => /^v\d+$/.test(name) && existsSync(`${PUBLIC}${name}/manifest.json`))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
    .at(-1)
}

/** The folder of the newest published snapshot, ending in "/", or undefined. */
export const REAL_DATA = (() => {
  const name = newest()
  return name ? `${PUBLIC}${name}/` : undefined
})()
export const hasRealData = REAL_DATA !== undefined

/** The real files as a data source; `overrides` replace single files (for refusal tests). */
export function realSource(overrides: Partial<Record<string, string | ArrayBuffer>> = {}) {
  const folder = REAL_DATA ?? ''
  return {
    text: vi.fn(async (path: string) => {
      const override = overrides[path]
      return typeof override === 'string' ? override : readFile(folder + path, 'utf8')
    }),
    bytes: vi.fn(async (path: string) => {
      const override = overrides[path]
      if (override instanceof ArrayBuffer) return override
      const file = await readFile(folder + path)
      return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
    }),
  } satisfies DataSource
}

/** A real file of the snapshot, parsed. */
export async function realJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile((REAL_DATA ?? '') + path, 'utf8')) as T
}

let shared: Promise<PublicData> | undefined

/** The real data, opened once per test file. */
export function realData(): Promise<PublicData> {
  shared ??= openPublicData(realSource())
  return shared
}

/** A real project's index and full record, by contract ID. */
export async function realProject(
  contractId: string,
): Promise<{ index: number; project: Project }> {
  const data = await realData()
  const index = await data.indexOf(contractId)
  if (index === undefined) throw new Error(`${contractId} is not in the real data`)
  return { index, project: await data.project(index) }
}

let lookup: Promise<PlaceLookup> | undefined

/** The real places, barangays, and barangay borders, indexed: what the map names places with. */
export function realLookup(): Promise<PlaceLookup> {
  lookup ??= (async () => {
    const data = await realData()
    const [barangays, outlines] = await Promise.all([data.barangays(), data.barangayOutlines()])
    return { places: data.places, barangays, index: new BarangayIndex(outlines ?? []) }
  })()
  return lookup
}
