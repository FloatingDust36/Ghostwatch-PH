import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index.js'

// The Worker answers /dpwh/* only: it checks the fetch key with the API, asks DPWH politely, hands
// back DPWH's answer as received, and passes on a stop at the first answer that isn't data.
const ENV = { GHOSTWATCH_API: 'https://api.test' }
const DPWH = 'https://api.transparency.dpwh.gov.ph'

type Call = { url: string; headers: Record<string, string>; redirect?: string }

/** A stand-in for the network: the API accepts the keys given, DPWH answers with `dpwh`. */
function network(dpwh: () => Response, goodKeys: string[] = ['good']) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, headers, redirect: init?.redirect })
      if (url.startsWith(ENV.GHOSTWATCH_API)) {
        const key = headers['X-GhostWatch-Fetch-Key']
        return new Response('{}', { status: goodKeys.includes(key) ? 200 : 401 })
      }
      return dpwh()
    }),
  )
  return calls
}

const json = (body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': type } })

const ask = (path: string, key: string | null = 'good', method = 'GET') =>
  worker.fetch(
    new Request(`https://site.test${path}`, {
      method,
      headers: key ? { 'X-GhostWatch-Fetch-Key': key } : {},
    }),
    ENV,
  )

afterEach(() => vi.unstubAllGlobals())

describe('the fetch key', () => {
  it('is required, and the API must accept it', async () => {
    const calls = network(() => json({ code: 'SUCCESS' }))
    expect((await ask('/dpwh/list?page=1&limit=5', null)).status).toBe(401)
    expect((await ask('/dpwh/list?page=1&limit=5', 'wrong')).status).toBe(401)
    expect(calls.some((c) => c.url.startsWith(DPWH))).toBe(false)
  })

  it('is asked of the API once for a run of calls', async () => {
    const calls = network(() => json({ code: 'SUCCESS' }), ['kept'])
    await ask('/dpwh/record/24MC0100', 'kept')
    await ask('/dpwh/record/24MC0101', 'kept')
    expect(calls.filter((c) => c.url.startsWith(ENV.GHOSTWATCH_API))).toHaveLength(1)
  })
})

describe('asking DPWH', () => {
  it('asks for a list page by number and size, under an honest name, following no redirect', async () => {
    const calls = network(() => json({ code: 'SUCCESS', data: { data: [] } }))
    const answer = await ask('/dpwh/list?page=3&limit=500')
    expect(answer.status).toBe(200)
    const sent = calls.find((c) => c.url.startsWith(DPWH))!
    expect(sent.url).toBe(`${DPWH}/projects?page=3&limit=500`)
    expect(sent.headers['User-Agent']).toMatch(/^GhostWatchPH\/0\.1 \(student research project/)
    expect(sent.redirect).toBe('manual')
  })

  it('asks for one record by contract ID', async () => {
    const calls = network(() => json({ code: 'SUCCESS', data: { contractId: '24MC0100' } }))
    await ask('/dpwh/record/24MC0100')
    expect(calls.find((c) => c.url.startsWith(DPWH))!.url).toBe(`${DPWH}/projects/24MC0100`)
  })

  it('hands back DPWH’s answer exactly as received', async () => {
    const text = '{"code":"SUCCESS",  "data":{"contractId":"24MC0100","x":1.50}}'
    network(
      () => new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    expect(await (await ask('/dpwh/record/24MC0100')).text()).toBe(text)
  })

  it('refuses pages past 1,000 projects, odd numbers, and addresses that are not its own', async () => {
    const calls = network(() => json({ code: 'SUCCESS' }))
    expect((await ask('/dpwh/list?page=1&limit=1001')).status).toBe(400)
    expect((await ask('/dpwh/list?page=0&limit=10')).status).toBe(400)
    expect((await ask('/dpwh/list?page=x&limit=10')).status).toBe(400)
    expect((await ask('/dpwh/record/..%2Fadmin')).status).toBe(404)
    expect((await ask('/dpwh/other')).status).toBe(404)
    expect((await ask('/dpwh/list?page=1&limit=10', 'good', 'POST')).status).toBe(405)
    expect(calls.some((c) => c.url.startsWith(DPWH))).toBe(false)
  })
})

describe('stopping', () => {
  it.each([
    [
      'a check page',
      () =>
        new Response('<html>Just a moment…</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    ],
    [
      'a refusal',
      () =>
        new Response('{"error":"blocked"}', {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
    ],
    [
      'a rate limit',
      () => new Response('{}', { status: 429, headers: { 'Content-Type': 'application/json' } }),
    ],
    ['an answer without data', () => json({ code: 'ERROR' })],
    [
      'an unreadable answer',
      () =>
        new Response('not json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ],
  ])('passes on %s as a stop, without trying again', async (_name, reply) => {
    const calls = network(reply)
    const answer = await ask('/dpwh/record/24MC0100')
    expect(answer.status).toBe(502)
    expect(typeof ((await answer.json()) as { stop: string }).stop).toBe('string')
    expect(calls.filter((c) => c.url.startsWith(DPWH))).toHaveLength(1)
  })

  it('passes on a network failure as a stop', async () => {
    network(() => {
      throw new TypeError('network')
    })
    expect((await ask('/dpwh/record/24MC0100')).status).toBe(502)
  })
})
