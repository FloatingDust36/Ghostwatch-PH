import { httpSource, type DataSource } from './publicData'

/**
 * The files a build rewrote since the map's files were made (A19, ADR 0081): the build puts them
 * in Supabase Storage with an `overlay.json` that lists them and says when it started. A project
 * published before that time is already in them; one published after it is still read live.
 */
export interface Overlay {
  built_at: string
  files: string[]
}

/** Where the build's files are: the public bucket of the project's Storage. */
export function overlayUrl(): string | null {
  const project = import.meta.env.VITE_SUPABASE_URL as string | undefined
  if (!project) return null
  const bucket = import.meta.env.VITE_SUPABASE_SCHEMA === 'test' ? 'map-test' : 'map'
  return `${project.replace(/\/$/, '')}/storage/v1/object/public/${bucket}`
}

/** The overlay, or null when no build has run (or Storage cannot be reached: the map's files
 *  are then shown as they are). */
export async function loadOverlay(
  url: string | null = overlayUrl(),
  fetcher: typeof fetch = fetch,
): Promise<Overlay | null> {
  if (!url) return null
  try {
    const response = await fetcher(`${url}/overlay.json`, { cache: 'no-cache' })
    if (!response.ok) return null
    const overlay = (await response.json()) as Overlay
    return Array.isArray(overlay.files) && typeof overlay.built_at === 'string' ? overlay : null
  } catch {
    return null
  }
}

/** The files, each from the build when it rewrote it and from the map's own folder otherwise. */
export function overlaySource(base: DataSource, built: DataSource, files: string[]): DataSource {
  const mine = new Set(files)
  const pick = (path: string): DataSource => {
    if (mine.has(path)) return built
    // A gzip copy of a table the build rewrote is the old table: ask for the plain file.
    if (path.endsWith('.bin.gz') && mine.has(path.slice(0, -3))) {
      return {
        text: () => Promise.reject(new Error(`${path} is older than the build`)),
        bytes: () => Promise.reject(new Error(`${path} is older than the build`)),
      }
    }
    return base
  }
  return {
    text: (path) => pick(path).text(path),
    bytes: (path) => pick(path).bytes(path),
  }
}

/** The map's files with the build's laid over them, and the build's time (null: no build). */
export async function withOverlay(
  baseUrl: string,
  url: string | null = overlayUrl(),
): Promise<{ source: DataSource; builtAt: string | null }> {
  const base = httpSource(baseUrl)
  const overlay = await loadOverlay(url)
  if (!overlay || !url) return { source: base, builtAt: null }
  return { source: overlaySource(base, httpSource(url), overlay.files), builtAt: overlay.built_at }
}
