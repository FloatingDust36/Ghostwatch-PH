/*
 * The site's Worker (ADR 0054): it answers only /dpwh/*, the way GhostWatch asks DPWH for its
 * project list and records. Everything else is the static site.
 *
 *   GET /dpwh/list?page=N&limit=M   a page of DPWH's project list
 *   GET /dpwh/record/{contractId}   one project's record
 *   GET /dpwh/images/{contractId}?page=N   a page of one project's photo list
 *
 * Every request needs a fetch key (header X-GhostWatch-Fetch-Key) that GhostWatch's API issued to
 * a signed-in administrator, and is checked with the API. The Worker asks DPWH politely (ADR
 * 0055): an honest name, nothing disguised, one request at a time per call (the page doing the fetch
 * waits 2 seconds between calls), and it stops at the first answer that isn't DPWH's data (a
 * check, a refusal, an error), passing that on instead of trying again or another way.
 */
const DPWH = 'https://api.transparency.dpwh.gov.ph'
const USER_AGENT =
  'GhostWatchPH/0.1 (student research project; reads public DPWH project records; ' +
  '+https://www.ghostwatchph.workers.dev)'
const CONTRACT_ID = /^[A-Za-z0-9-]{1,40}$/
const MOST_PER_PAGE = 1000
const KEY_HEADER = 'X-GhostWatch-Fetch-Key'

/** Keys the API has just confirmed (kept briefly in this isolate: one check, not one per call). */
const confirmed = new Map()
const CONFIRMED_FOR_MS = 60_000

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

async function keyWorks(env, key) {
  const until = confirmed.get(key)
  if (until && until > Date.now()) return true
  let response
  try {
    response = await fetch(`${env.GHOSTWATCH_API.replace(/\/$/, '')}/dpwh/fetch`, {
      headers: { [KEY_HEADER]: key },
    })
  } catch {
    return false
  }
  if (!response.ok) return false
  confirmed.set(key, Date.now() + CONFIRMED_FOR_MS)
  return true
}

/** One request to DPWH: its answer as received, or a reason to stop. */
async function ask(path) {
  let response
  try {
    response = await fetch(`${DPWH}${path}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      redirect: 'manual',
    })
  } catch {
    return reply(502, { stop: 'DPWH couldn’t be reached (the network).' })
  }
  const text = await response.text()
  const type = response.headers.get('content-type') || ''
  if (!response.ok || !type.includes('json')) {
    return reply(502, {
      stop: `DPWH didn’t answer with data (${response.status}); it may be asking for a check.`,
    })
  }
  let envelope
  try {
    envelope = JSON.parse(text)
  } catch {
    return reply(502, { stop: 'DPWH’s answer wasn’t readable.' })
  }
  if (!envelope || envelope.code !== 'SUCCESS') {
    return reply(502, { stop: 'DPWH answered without data.' })
  }
  // As received: the page parses it, and GhostWatch keeps it unchanged.
  return new Response(text, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method !== 'GET') return reply(405, { stop: 'Only GET.' })
    const key = request.headers.get(KEY_HEADER)
    if (!key || !(await keyWorks(env, key))) {
      return reply(401, {
        stop: 'This fetch key doesn’t work: start the fetch again on the Import Project tab.',
      })
    }
    if (url.pathname === '/dpwh/list') {
      const page = Number(url.searchParams.get('page'))
      const limit = Number(url.searchParams.get('limit'))
      if (
        !Number.isInteger(page) ||
        page < 1 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MOST_PER_PAGE
      ) {
        return reply(400, { stop: 'A page of at most 1,000 projects.' })
      }
      return ask(`/projects?page=${page}&limit=${limit}`)
    }
    const record = url.pathname.match(/^\/dpwh\/record\/([^/]+)$/)
    if (record && CONTRACT_ID.test(decodeURIComponent(record[1]))) {
      return ask(`/projects/${encodeURIComponent(decodeURIComponent(record[1]))}`)
    }
    const images = url.pathname.match(/^\/dpwh\/images\/([^/]+)$/)
    if (images && CONTRACT_ID.test(decodeURIComponent(images[1]))) {
      const page = Number(url.searchParams.get('page') ?? 1)
      if (!Number.isInteger(page) || page < 1 || page > 20) {
        return reply(400, { stop: 'Not a page of photos.' })
      }
      return ask(
        `/projects/${encodeURIComponent(decodeURIComponent(images[1]))}/images?page=${page}`,
      )
    }
    return reply(404, { stop: 'Not a fetch address.' })
  },
}
