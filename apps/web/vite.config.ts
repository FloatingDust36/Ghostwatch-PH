import { createReadStream, readdirSync, statSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// Dev and preview servers bind to 127.0.0.1 only, never all interfaces.
const local = { host: '127.0.0.1', port: 5173, strictPort: true }

// The pipeline writes public data snapshots here (gitignored); deployed builds use a CDN instead.
const DATA_ROOT = fileURLToPath(new URL('../../data/public', import.meta.url))
const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.bin': 'application/octet-stream',
}

/** The newest published snapshot folder (v1, v2, …), or undefined when there is none. */
function latestSnapshot(): string | undefined {
  let names: string[]
  try {
    names = readdirSync(DATA_ROOT).filter((name) => /^v\d+$/.test(name))
  } catch {
    return undefined
  }
  return names.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).at(-1)
}

/**
 * Serves data/public/ at /data/ on the local dev and preview servers. /data/latest/ is the newest
 * published snapshot, so the app never names one.
 */
function localData(): Plugin {
  const serve: Connect.NextHandleFunction = (req, res: ServerResponse, next) => {
    let relative = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '')
    if (relative.startsWith('latest/')) {
      const latest = latestSnapshot()
      if (latest) relative = latest + relative.slice('latest'.length)
    }
    const path = resolve(DATA_ROOT, relative)
    if (!path.startsWith(DATA_ROOT + sep)) {
      res.statusCode = 403 // outside the data folder
      res.end()
      return
    }
    let size: number
    try {
      const stat = statSync(path)
      if (!stat.isFile()) return next()
      size = stat.size
    } catch {
      res.statusCode = 404
      res.end()
      return
    }
    res.setHeader('Content-Type', CONTENT_TYPES[extname(path)] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store') // the data is regenerated often while developing
    res.setHeader('Content-Length', size)
    createReadStream(path).pipe(res)
  }
  return {
    name: 'ghostwatch-local-data',
    configureServer: (server) => void server.middlewares.use('/data', serve),
    configurePreviewServer: (server) => void server.middlewares.use('/data', serve),
  }
}

export default defineConfig({
  // The router plugin must run before the React plugin.
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), localData()],
  // The repo root's .env; Vite hands the browser only the VITE_ names (public values), never the
  // secret key or the pepper.
  envDir: '../..',
  server: local,
  preview: local,
  // ONNX Runtime (the admin screen's OCR) loads its WebAssembly engine from beside its own code;
  // pre-bundling would move the code away from those files.
  optimizeDeps: { exclude: ['onnxruntime-web', 'onnxruntime-web/wasm', 'onnxruntime-web/jspi'] },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // The tests that read the real published snapshot (src/test/realData.ts) open about 100 MB in
    // beforeAll, which can pass Vitest's 10 s default on a busy machine. Where the snapshot is
    // absent — a clean checkout, CI — those hooks return at once and their suites skip.
    hookTimeout: 30_000,
    // The same snapshot makes single tests slow too (a card for a real project, a table of its
    // sites): about a second when the machine is idle, past Vitest's 5 s default when it is busy.
    testTimeout: 30_000,
  },
})
