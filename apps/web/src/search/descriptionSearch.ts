import type { Request, Response } from './descriptions.worker'

export interface DescriptionResult {
  index: number
  description: string
}

/**
 * The main thread's side of description search: starts the worker on first use and answers
 * only the latest query (older answers arriving late are dropped).
 */
export class DescriptionSearch {
  private worker: Worker | null = null
  private latest = 0
  private pending = new Map<number, (results: DescriptionResult[]) => void>()
  /** The published folder (its manifest lists the descriptions' files). */
  private readonly base: string

  constructor(base: string) {
    this.base = base.replace(/\/$/, '')
  }

  private start(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./descriptions.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (event: MessageEvent<Response>) => {
      const message = event.data
      if (message.type === 'error') {
        // Descriptions couldn't load: answer every waiting search with nothing (places and
        // IDs still work); the worker retries the download on the next search.
        for (const resolve of this.pending.values()) resolve([])
        this.pending.clear()
        return
      }
      this.pending.get(message.id)?.(message.id === this.latest ? message.results : [])
      this.pending.delete(message.id)
    }
    worker.postMessage({ type: 'load', base: this.base } satisfies Request)
    this.worker = worker
    return worker
  }

  /** Resolves with matches, or with [] if a newer search replaced this one. */
  search(query: string, limit = 6): Promise<DescriptionResult[]> {
    const id = ++this.latest
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.start().postMessage({ type: 'search', id, query, limit } satisfies Request)
    })
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    for (const resolve of this.pending.values()) resolve([])
    this.pending.clear()
  }
}
