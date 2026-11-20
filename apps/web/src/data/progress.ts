/**
 * How far the map's two tables have downloaded, for the loading screen: bytes received against
 * the files' sizes (when the server says them). Only the tables are counted: they are most of
 * what the first map waits for.
 */
export interface LoadProgress {
  /** Bytes received so far, over the tables that have started. */
  loaded: number
  /** Their sizes added up; null while any size is unknown. */
  total: number | null
  /** Tables started, and finished (received in full). */
  started: number
  finished: number
  /** How many projects the data holds, once the manifest has said. */
  projects: number | null
}

const EMPTY: LoadProgress = { loaded: 0, total: null, started: 0, finished: 0, projects: null }
let current: LoadProgress = EMPTY
const files = new Map<string, { loaded: number; total: number | null; done: boolean }>()
const listeners = new Set<() => void>()

function publish(projects = current.projects) {
  let loaded = 0
  let total: number | null = 0
  let finished = 0
  for (const f of files.values()) {
    loaded += f.loaded
    total = total === null || f.total === null ? null : total + f.total
    if (f.done) finished++
  }
  current = { loaded, total: files.size ? total : null, started: files.size, finished, projects }
  for (const listener of listeners) listener()
}

export function subscribeProgress(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const progressSnapshot = (): LoadProgress => current

export function noteProjectCount(projects: number) {
  publish(projects)
}

/** Start again (a retry after a failed load). */
export function resetProgress() {
  files.clear()
  current = EMPTY
  for (const listener of listeners) listener()
}

/** The same response, its body counted as it arrives. */
export function counted(path: string, response: Response): Response {
  if (!response.body) return response
  const size = Number(response.headers.get('content-length'))
  // A size describes the bytes received only when the server hasn't compressed them on the way.
  const total = size > 0 && !response.headers.get('content-encoding') ? size : null
  const entry = { loaded: 0, total, done: false }
  files.set(path, entry)
  publish()
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      entry.loaded += chunk.byteLength
      publish()
      controller.enqueue(chunk)
    },
    flush() {
      entry.done = true
      if (entry.total === null) entry.total = entry.loaded
      publish()
    },
  })
  return new Response(response.body.pipeThrough(counter), {
    status: response.status,
    headers: response.headers,
  })
}
