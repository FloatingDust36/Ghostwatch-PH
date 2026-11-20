// Builds the whole site for Cloudflare (Workers static assets, ADR 0033) into dist/: the web app,
// the newest published map data at /data/latest/, and the OCR models at /ocr/models/.
//
//   pnpm --dir apps/web site https://<the API's address on Render>
//
// Then upload it: pnpm --dir apps/web exec wrangler deploy (settings in wrangler.jsonc)
//
// The build reads the public Supabase schema and the given API, whatever the local .env says for
// trying things out (VITE_SUPABASE_SCHEMA=test is for this computer only). Nothing here is
// committed: dist/ and the data are gitignored (hard rule 5).

import { execSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(WEB, 'dist')
const PUBLISHED = join(WEB, '..', '..', 'data', 'public')
const MAX_FILES = 20_000 // Cloudflare Workers static assets, free plan (checked 2026-11-09)
const MAX_FILE = 25 * 2 ** 20 // 25 MiB a file
const PART_LINES = 100_000 // as the publish step writes them (docs/public-data.md)

const api = process.argv[2]
if (!api || !/^https:\/\/[^/]+$/.test(api.replace(/\/$/, ''))) {
  console.error(
    "Give the API's address: pnpm --dir apps/web site https://ghostwatch-api.onrender.com",
  )
  process.exit(1)
}
if (!existsSync(join(WEB, 'public', 'ocr', 'models', 'rec.onnx'))) {
  console.error('The OCR models are missing: run pnpm --dir apps/web ocr-models first.')
  process.exit(1)
}

// 1. The web app, for the public schema and the deployed API.
console.log('Building the web app…')
const env = {
  ...process.env,
  VITE_API_URL: api.replace(/\/$/, ''),
  VITE_SUPABASE_SCHEMA: 'public',
  VITE_DATA_URL: '/data/latest',
}
execSync('pnpm run build', { cwd: WEB, env, stdio: 'inherit' })

// 2. The newest published map data, as /data/latest/.
const versions = readdirSync(PUBLISHED)
  .filter((name) => /^v\d+$/.test(name))
  .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
if (!versions.length)
  throw new Error('No published map data in data/public (run the publish step).')
const newest = join(PUBLISHED, versions.at(-1))
const data = join(DIST, 'data', 'latest')
console.log(`Copying the map data (${versions.at(-1)})…`)
rmSync(join(DIST, 'data'), { recursive: true, force: true })
mkdirSync(data, { recursive: true })
cpSync(newest, data, { recursive: true })

// A folder published before ADR 0032 has one descriptions.txt: split it as the publish step now
// does, and list the parts in the manifest.
const manifestPath = join(data, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (!manifest.descriptions && existsSync(join(data, 'descriptions.txt'))) {
  const lines = readFileSync(join(data, 'descriptions.txt'), 'utf8').split('\n')
  if (lines.at(-1) === '') lines.pop()
  mkdirSync(join(data, 'descriptions'))
  manifest.descriptions = []
  for (let k = 0; k * PART_LINES < Math.max(lines.length, 1); k++) {
    const name = `descriptions/${String(k).padStart(4, '0')}.txt`
    const part = lines.slice(k * PART_LINES, (k + 1) * PART_LINES)
    writeFileSync(join(data, name), part.map((line) => line + '\n').join(''))
    manifest.descriptions.push(name)
  }
  rmSync(join(data, 'descriptions.txt'))
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`  descriptions split into ${manifest.descriptions.length} parts`)
}

// The two tables the map draws from are binary, which Cloudflare sends uncompressed: a gzip copy
// beside each (the app reads it first) cuts them from about 8 MB to 3.5 MB.
for (const table of [manifest.projects.file, manifest.sites.file]) {
  const raw = readFileSync(join(data, table))
  writeFileSync(join(data, `${table}.gz`), gzipSync(raw, { level: 9 }))
  console.log(`  ${table}.gz written`)
}

// 3. Cache rules: the app's hashed files and the models never change. The data keeps one address
// and is replaced by a new snapshot, so browsers check it again on every visit (an unchanged file
// answers "not modified", nothing downloaded again): a browser never pairs a new app with old data
// it kept.
writeFileSync(
  join(DIST, '_headers'),
  [
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/ocr/*',
    '  Cache-Control: public, max-age=604800',
    '/data/*',
    '  Cache-Control: public, no-cache',
    '',
  ].join('\n'),
)
// No 404.html: Cloudflare serves the app for every other address (wrangler.jsonc, its routes).
rmSync(join(DIST, '404.html'), { force: true })

// 4. Cloudflare's limits, checked before uploading.
let files = 0
let bytes = 0
const tooBig = []
const walk = (folder) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) walk(path)
    else {
      const size = statSync(path).size
      files++
      bytes += size
      if (size > MAX_FILE)
        tooBig.push(`${relative(DIST, path)} (${(size / 2 ** 20).toFixed(1)} MiB)`)
    }
  }
}
walk(DIST)
console.log(`Site ready in ${DIST}: ${files} files, ${(bytes / 1e9).toFixed(2)} GB`)
if (files > MAX_FILES) throw new Error(`${files} files: Cloudflare allows ${MAX_FILES}`)
if (tooBig.length) throw new Error(`Over 25 MiB, not allowed: ${tooBig.join(', ')}`)
console.log("Within Cloudflare's limits. Upload it with:")
console.log('  pnpm --dir apps/web exec wrangler deploy')
