/**
 * Searches project descriptions off the main thread, so typing never stutters. Loads the
 * descriptions once (one line per project, in project-index order): the parts the manifest lists,
 * or descriptions.txt in folders published before ADR 0032.
 */
import { normalize } from '../map/municipalities'
import { searchDescriptions } from './search'

export type Request =
  { type: 'load'; base: string } | { type: 'search'; id: number; query: string; limit: number }

export type Response =
  | { type: 'results'; id: number; results: { index: number; description: string }[] }
  | { type: 'error'; message: string }

// The worker's global scope. Typed by hand: the app's TypeScript setup has the page's (DOM)
// types, which clash with the separate WebWorker type library.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null
  postMessage(message: Response): void
}

let originals: string[] = []
let normalized: string[] = []
let loading: Promise<void> | null = null
let source = ''

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { cache: 'no-cache' }) // as publicData.ts httpSource
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.text()
}

/** The descriptions' files, from the published folder's manifest. */
async function parts(base: string): Promise<string[]> {
  const manifest = JSON.parse(await fetchText(`${base}/manifest.json`)) as {
    descriptions?: string[]
  }
  return (manifest.descriptions ?? ['descriptions.txt']).map((name) => `${base}/${name}`)
}

function load(base = source): Promise<void> {
  source = base
  loading ??= parts(base)
    .then((urls) => Promise.all(urls.map(fetchText)))
    .then((texts) => texts.join(''))
    .then((text) => {
      originals = text.split('\n')
      if (originals.at(-1) === '') originals.pop()
      normalized = originals.map(normalize)
    })
    .catch((error: unknown) => {
      loading = null // try again on the next search
      throw error
    })
  return loading
}

scope.onmessage = async (event: MessageEvent<Request>) => {
  const message = event.data
  try {
    if (message.type === 'load') {
      await load(message.base)
    } else {
      await load() // already loaded: returns at once; after a failure: tries again
      const results = searchDescriptions(normalized, message.query, message.limit).map((index) => ({
        index,
        description: originals[index],
      }))
      scope.postMessage({ type: 'results', id: message.id, results })
    }
  } catch (error) {
    scope.postMessage({ type: 'error', message: String(error) })
  }
}
