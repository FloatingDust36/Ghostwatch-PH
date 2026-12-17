import { counted, noteProjectCount } from './progress'
import {
  FORMAT_VERSION,
  manifestSchema,
  type Barangay,
  type AreaKind,
  type Lines,
  type Manifest,
  type MunicipalityOutline,
  type Outline,
  type Places,
  type Project,
  type Projects,
  type Sites,
} from './format'

/** Where the files come from: HTTP in the app, the file system in tests. */
export interface DataSource {
  text(path: string): Promise<string>
  bytes(path: string): Promise<ArrayBuffer>
}

/** The one interface screens use for data. Nothing else reads the files. */
export interface PublicData {
  manifest: Manifest
  /** One row per project: red flags, band, category, award. */
  projects: Projects
  /** One row per site: where each project builds. */
  sites: Sites
  places: Places
  /** The full record of the project at this index (loads its chunk on first use). */
  project(index: number): Promise<Project>
  /** The index of a contract ID, or undefined if no project has it. */
  indexOf(contractId: string): Promise<number | undefined>
  ids(): Promise<readonly string[]>
  /**
   * A project's record exactly as the source holds it (these files' copy, by contract ID), or
   * null if these files have none for it. Loaded only when asked.
   */
  sourceRecord(contractId: string): Promise<Record<string, unknown> | null>
  descriptions(): Promise<readonly string[]>
  barangays(): Promise<readonly Barangay[]>
  /** Barangay borders in barangays() order, or null if this snapshot has none. */
  barangayOutlines(): Promise<readonly Outline[] | null>
  /**
   * One place's border, for drawing it in focus, or null if this snapshot has none. Cities,
   * municipalities, and barangays at full detail (a barangay from its city's file, else its
   * simplified border); regions and provinces as simplified together. index is into
   * places.regions, places.provinces, places.municipalities, or barangays().
   */
  outline(kind: AreaKind, index: number): Promise<Outline | null>
  /** The lines between the units of a level, or null if this snapshot has none. */
  borders(level: AreaKind): Promise<Lines | null>
}

export class DataFormatError extends Error {}

/** JSON from gzip-compressed bytes (the browser's own decompression). */
async function gunzipJson<T>(bytes: ArrayBuffer): Promise<T> {
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text()) as T
}

export function httpSource(baseUrl: string): DataSource {
  const base = baseUrl.replace(/\/$/, '')
  const get = async (path: string) => {
    // Started by index.html as the page opened, before this code had loaded: used once.
    const url = `${base}/${path}`
    // The tables are counted as they arrive, for the loading screen's progress bar.
    const watch = (response: Response) =>
      /\.bin(\.gz)?$/.test(path) ? counted(path, response) : response
    const early = (globalThis as { __gwEarly?: Record<string, Promise<Response | null>> }).__gwEarly
    const ahead = early?.[url]
    if (ahead) {
      delete early[url]
      const response = await ahead
      if (response?.ok) return watch(response)
    }
    // Checked with the server every time (an unchanged file answers "not modified"), whatever a
    // browser kept: the data keeps one address and changes with each snapshot.
    const response = await fetch(url, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
    return watch(response)
  }
  return {
    text: async (path) => (await get(path)).text(),
    bytes: async (path) => (await get(path)).arrayBuffer(),
  }
}

/**
 * A table file, from its gzip copy when there is one (the deployed site has them, as binary
 * files travel uncompressed), else as is (the dev server).
 */
async function tableBytes(source: DataSource, file: string): Promise<ArrayBuffer> {
  let zipped: ArrayBuffer
  try {
    zipped = await source.bytes(`${file}.gz`)
  } catch {
    return source.bytes(file)
  }
  const stream = new Response(zipped).body!.pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

const ARRAYS = {
  float32: Float32Array,
  uint32: Uint32Array,
  uint16: Uint16Array,
  uint8: Uint8Array,
} as const
const PROJECT_COLUMNS: Record<string, string> = {
  award: 'award',
  red_flags: 'redFlags',
  band: 'band',
  category_group: 'categoryGroup',
  status: 'status',
}
const SITE_COLUMNS: Record<string, string> = {
  lng: 'lng',
  lat: 'lat',
  project: 'project',
  barangay: 'barangay',
  municipality: 'municipality',
  province: 'province',
  region: 'region',
  water: 'water',
}

/** Typed-array views onto one downloaded table file, by the manifest's column offsets. */
function readTable(
  table: Manifest['projects'],
  count: number,
  names: Record<string, string>,
  buffer: ArrayBuffer,
): Record<string, unknown> {
  if (buffer.byteLength !== table.bytes) {
    throw new DataFormatError(
      `${table.file} is ${buffer.byteLength} bytes, expected ${table.bytes}`,
    )
  }
  const columns: Record<string, unknown> = { count }
  for (const column of table.columns) {
    const key = names[column.name]
    if (!key) continue // a newer column this app doesn't use yet
    columns[key] = new ARRAYS[column.type](buffer, column.offset, count)
  }
  for (const key of Object.values(names)) {
    if (!columns[key]) throw new DataFormatError(`${table.file} has no ${key} column`)
  }
  return columns
}

/** Where each project's run of sites starts (sites are ordered by project). */
function siteStarts(project: Uint32Array, projects: number): Uint32Array {
  const start = new Uint32Array(projects + 1)
  for (let row = 0; row < project.length; row++) start[project[row] + 1]++
  for (let i = 0; i < projects; i++) start[i + 1] += start[i]
  return start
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

  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    throw new DataFormatError('This device stores numbers big-endian; the map data cannot load.')
  }
  noteProjectCount(manifest.counts.projects)
  const [projectBytes, siteBytes, placesText] = await Promise.all([
    tableBytes(source, manifest.projects.file),
    tableBytes(source, manifest.sites.file),
    source.text('places.json'),
  ])
  const { counts } = manifest
  const projects = readTable(
    manifest.projects,
    counts.projects,
    PROJECT_COLUMNS,
    projectBytes,
  ) as unknown as Projects
  const siteColumns = readTable(manifest.sites, counts.sites, SITE_COLUMNS, siteBytes)
  const sites = {
    ...siteColumns,
    start: siteStarts(siteColumns.project as Uint32Array, counts.projects),
  } as unknown as Sites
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

  // One file per place, fetched once; a missing file means no border for that place.
  const files = new Map<string, () => Promise<unknown>>()
  const optionalFile = <T>(file: string): Promise<T | null> => {
    if (!files.has(file)) {
      files.set(
        file,
        once(async () => {
          try {
            return JSON.parse(await source.text(file)) as T
          } catch {
            return null
          }
        }),
      )
    }
    return files.get(file)!() as Promise<T | null>
  }
  const folders: Record<Exclude<AreaKind, 'barangay'>, string | undefined> = {
    region: manifest.region_outlines,
    province: manifest.province_outlines,
    municipality: manifest.municipality_outlines,
  }
  const areaFile = <T>(kind: Exclude<AreaKind, 'barangay'>, index: number) => {
    const folder = folders[kind]
    if (!folder || !Number.isInteger(index) || index < 0) return Promise.resolve(null)
    return optionalFile<T>(`${folder}/${String(index).padStart(4, '0')}.json`)
  }
  // The source's records, one compressed file of chunk_size each, kept once read.
  const parts = new Map<string, Promise<Record<string, unknown>[]>>()
  const sourceParts = (file: string) => {
    if (!parts.has(file)) {
      const read = source.bytes(file).then(gunzipJson<Record<string, unknown>[]>)
      read.catch(() => parts.delete(file)) // a failed read is tried again next time
      parts.set(file, read)
    }
    return parts.get(file)!
  }
  const ids = once(async () => lines(await source.text('ids.txt')))
  const idIndex = once(async () => new Map((await ids()).map((id, i) => [id, i])))

  const barangays = once(async () => JSON.parse(await source.text('barangays.json')) as Barangay[])
  const barangayOutlines = once(async () => {
    const file = manifest.barangay_outlines
    return file ? (JSON.parse(await source.text(file)) as Outline[]) : null
  })

  return {
    manifest,
    projects,
    sites,
    places,
    async project(index) {
      if (!Number.isInteger(index) || index < 0 || index >= projects.count) {
        throw new RangeError(`No project at index ${index}`)
      }
      const records = await chunk(Math.floor(index / manifest.chunk_size))
      return records[index % manifest.chunk_size]
    },
    indexOf: async (contractId) => (await idIndex()).get(contractId),
    async sourceRecord(contractId) {
      const folder = manifest.source_records
      const index = (await idIndex()).get(contractId)
      if (!folder || index === undefined) return null
      const part = sourceParts(
        `${folder}/${String(Math.floor(index / manifest.chunk_size)).padStart(4, '0')}.json.gz`,
      )
      return (await part)[index % manifest.chunk_size] ?? null
    },
    ids,
    // In parts listed by the manifest; one descriptions.txt in folders published by older builds.
    descriptions: once(async () => {
      const parts = manifest.descriptions ?? ['descriptions.txt']
      return lines((await Promise.all(parts.map((name) => source.text(name)))).join(''))
    }),
    barangays,
    barangayOutlines,
    async outline(kind, index) {
      if (kind !== 'barangay') return areaFile<Outline>(kind, index)
      const barangay = (await barangays())[index]
      if (!barangay) return null
      const municipalityFile = await areaFile<MunicipalityOutline>(
        'municipality',
        barangay.municipality,
      )
      const detail = municipalityFile?.barangays?.find((b) => b.barangay === index)
      return detail ?? (await barangayOutlines())?.[index] ?? null
    },
    async borders(level) {
      const file = manifest.borders?.[level]
      return file ? ((await optionalFile<{ lines: Lines }>(file))?.lines ?? null) : null
    },
  }
}
