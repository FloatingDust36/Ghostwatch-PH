import {
  FORMAT_VERSION,
  manifestSchema,
  type Barangay,
  type BarangayOutline,
  type Manifest,
  type Places,
  type Points,
  type Project,
} from './format'

/** Where the files come from: HTTP in the app, the file system in tests. */
export interface DataSource {
  text(path: string): Promise<string>
  bytes(path: string): Promise<ArrayBuffer>
}

/** The one interface screens use for data. Nothing else reads the files. */
export interface PublicData {
  manifest: Manifest
  points: Points
  places: Places
  /** The full record of the project at this index (loads its chunk on first use). */
  project(index: number): Promise<Project>
  /** The index of a contract ID, or undefined if no project has it. */
  indexOf(contractId: string): Promise<number | undefined>
  ids(): Promise<readonly string[]>
  descriptions(): Promise<readonly string[]>
  barangays(): Promise<readonly Barangay[]>
  /** Barangay borders in barangays() order, or null if this snapshot has none. */
  barangayOutlines(): Promise<readonly BarangayOutline[] | null>
}

export class DataFormatError extends Error {}

export function httpSource(baseUrl: string): DataSource {
  const base = baseUrl.replace(/\/$/, '')
  const get = async (path: string) => {
    const response = await fetch(`${base}/${path}`)
    if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
    return response
  }
  return {
    text: async (path) => (await get(path)).text(),
    bytes: async (path) => (await get(path)).arrayBuffer(),
  }
}

const ARRAYS = { float32: Float32Array, uint16: Uint16Array, uint8: Uint8Array } as const
const COLUMN_NAMES: Record<string, keyof Omit<Points, 'count'>> = {
  lng: 'lng',
  lat: 'lat',
  award: 'award',
  signals: 'signals',
  municipality: 'municipality',
  score: 'score',
  band: 'band',
  category_group: 'categoryGroup',
  region: 'region',
}

function readPoints(manifest: Manifest, buffer: ArrayBuffer): Points {
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    throw new DataFormatError('This device stores numbers big-endian; the map data cannot load.')
  }
  if (buffer.byteLength !== manifest.points.bytes) {
    throw new DataFormatError(
      `points.bin is ${buffer.byteLength} bytes, expected ${manifest.points.bytes}`,
    )
  }
  const count = manifest.counts.projects
  const points = { count } as Points
  for (const column of manifest.points.columns) {
    const key = COLUMN_NAMES[column.name]
    if (!key) continue // a newer column this app doesn't use yet
    const Array_ = ARRAYS[column.type]
    ;(points as unknown as Record<string, unknown>)[key] = new Array_(buffer, column.offset, count)
  }
  for (const key of Object.values(COLUMN_NAMES)) {
    if (!points[key]) throw new DataFormatError(`points.bin has no ${key} column`)
  }
  return points
}

function lines(text: string): string[] {
  const all = text.split('\n')
  if (all.at(-1) === '') all.pop()
  return all
}

/** Cache a loader's promise, but forget a failure so the next call retries. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = undefined
      throw error
    })
    return pending
  }
}

export async function openPublicData(source: DataSource): Promise<PublicData> {
  const parsed = manifestSchema.safeParse(JSON.parse(await source.text('manifest.json')))
  if (!parsed.success)
    throw new DataFormatError(`manifest.json is invalid: ${parsed.error.message}`)
  const manifest = parsed.data
  if (manifest.format_version !== FORMAT_VERSION) {
    throw new DataFormatError(
      `This app reads data format ${FORMAT_VERSION}; the data is format ${manifest.format_version}.`,
    )
  }

  const [buffer, placesText] = await Promise.all([
    source.bytes(manifest.points.file),
    source.text('places.json'),
  ])
  const points = readPoints(manifest, buffer)
  const places = JSON.parse(placesText) as Places

  const chunks = new Map<number, () => Promise<Project[]>>()
  const chunk = (n: number) => {
    if (!chunks.has(n)) {
      const name = `details/${String(n).padStart(4, '0')}.json`
      chunks.set(
        n,
        once(async () => JSON.parse(await source.text(name)) as Project[]),
      )
    }
    return chunks.get(n)!()
  }

  const ids = once(async () => lines(await source.text('ids.txt')))
  const idIndex = once(async () => new Map((await ids()).map((id, i) => [id, i])))

  return {
    manifest,
    points,
    places,
    async project(index) {
      if (!Number.isInteger(index) || index < 0 || index >= points.count) {
        throw new RangeError(`No project at index ${index}`)
      }
      const records = await chunk(Math.floor(index / manifest.chunk_size))
      return records[index % manifest.chunk_size]
    },
    indexOf: async (contractId) => (await idIndex()).get(contractId),
    ids,
    descriptions: once(async () => lines(await source.text('descriptions.txt'))),
    barangays: once(async () => JSON.parse(await source.text('barangays.json')) as Barangay[]),
    barangayOutlines: once(async () => {
      const file = manifest.barangay_outlines
      return file ? (JSON.parse(await source.text(file)) as BarangayOutline[]) : null
    }),
  }
}
