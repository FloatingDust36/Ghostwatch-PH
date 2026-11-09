// Fetches the OCR models the admin screen reads scanned documents with (A17, ADR 0031) into
// public/ocr/models/, where the website serves them. Run once, and before each build:
//
//   pnpm --dir apps/web ocr-models
//
// PaddleOCR's v6 small text detection and recognition models, its character list, and its page
// rotation model (Apache-2.0), as converted to ONNX by the eSearch-OCR project. Each download is
// checked against the SHA-256 it had when it was tested (2026-11-09); a changed file stops here.
// The files are not committed (hard rule 5): public/ocr/ is gitignored.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'ocr', 'models')
const RELEASES = 'https://github.com/xushengfeng/eSearch-OCR/releases/download'
const SOURCES = [
  {
    url: `${RELEASES}/4.0.0/ppocr_v6_small.zip`,
    sha256: '2e36eb4c59f57cd53d2324665887c0b20f08fad7002e6b2237045a55d590fb92',
    files: {
      'ppocr6_small_det.onnx': 'det.onnx',
      'ppocr6_small_rec.onnx': 'rec.onnx',
      'dic.txt': 'dic.txt',
    },
  },
  {
    url: `${RELEASES}/8.1.0/doc_cls.onnx`,
    sha256: 'f5516822af9262711e197ff224a8a9d884f8046a6321b762e34f8cbf082c45ef',
    file: 'doc_cls.onnx',
  },
]

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** The files of a zip archive, by name (stored or deflated entries, as these archives use). */
function unzip(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = zip.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip archive')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const files = {}
  for (let k = 0; k < count; k++) {
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const body = zip.subarray(start, start + size)
    files[name.split('/').at(-1)] = method === 0 ? body : inflateRawSync(body)
    at += 46 + nameLength + extraLength + commentLength
  }
  return files
}

async function download(url, expected) {
  process.stdout.write(`Downloading ${url} … `)
  const response = await fetch(url, { headers: { 'User-Agent': 'GhostWatchPH/0.1 (build)' } })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (sha256(data) !== expected) {
    throw new Error(`${url} changed since it was tested (sha256 ${sha256(data)}); not used`)
  }
  console.log(`${(data.length / 1e6).toFixed(1)} MB, checked`)
  return data
}

const notePath = join(OUT, 'SOURCE.json')
const note = existsSync(notePath) ? JSON.parse(readFileSync(notePath, 'utf8')) : {}
mkdirSync(OUT, { recursive: true })
for (const source of SOURCES) {
  const names = source.files ? Object.values(source.files) : [source.file]
  if (note[source.url]?.sha256 === source.sha256 && names.every((n) => existsSync(join(OUT, n)))) {
    console.log(`Already here: ${names.join(', ')}`)
    continue
  }
  const data = await download(source.url, source.sha256)
  if (source.files) {
    const files = unzip(data)
    for (const [inside, name] of Object.entries(source.files)) {
      if (!files[inside]) throw new Error(`${source.url} has no ${inside}`)
      writeFileSync(join(OUT, name), files[inside])
    }
  } else {
    writeFileSync(join(OUT, source.file), data)
  }
  note[source.url] = {
    sha256: source.sha256,
    retrieved_at: new Date().toISOString(),
    license: 'Apache-2.0 (PaddleOCR models; ONNX conversion by eSearch-OCR)',
    files: names,
  }
}
writeFileSync(notePath, JSON.stringify(note, null, 2) + '\n')
console.log(`OCR models ready in ${OUT}`)
