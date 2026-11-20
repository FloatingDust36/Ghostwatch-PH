import { describe, expect, it, vi } from 'vitest'
import { API_URL, ReportError, sendReport, trackReport, trackReports } from './reports'

// The API itself is tested in apps/api against the database; these check what the page does with
// its answers.
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

const REPORT = {
  body: 'The rainwater collector listed here is not at the barangay hall.',
  latitude: 7.2546,
  longitude: 124.99802,
  placeName: 'Brgy. New Alimodian, Matalam, Cotabato',
  contractId: '24MC0100',
  photos: [new File([new Uint8Array([0xff, 0xd8])], 'site.jpg', { type: 'image/jpeg' })],
}

describe('sendReport', () => {
  it('sends every field as a form and returns the code', async () => {
    const match = { contract_id: '24MC0100', description: 'CONSTRUCTION OF RAINWATER COLLECTOR' }
    const fetcher = answer(201, { code: 'GW-7KQ4M-2XP9D', match })
    expect(await sendReport(REPORT, fetcher)).toEqual({ code: 'GW-7KQ4M-2XP9D', match })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${API_URL}/reports`)
    const form = init.body as FormData
    expect(form.get('contract_id')).toBe('24MC0100')
    expect(form.get('latitude')).toBe('7.2546')
    expect(form.getAll('photo')).toHaveLength(1)
  })

  it('shows the API’s own message when it refuses', async () => {
    const tooMany = answer(429, { detail: 'This network has sent many reports recently.' })
    await expect(sendReport(REPORT, tooMany)).rejects.toThrow('sent many reports')
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(sendReport(REPORT, offline)).rejects.toBeInstanceOf(ReportError)
  })
})

describe('trackReport', () => {
  it('returns null for an unknown code', async () => {
    expect(await trackReport('GW-00000-00000', answer(404, { detail: 'No report' }))).toBeNull()
  })
})

describe('trackReports', () => {
  it('sends every code in one request and returns each answer', async () => {
    const fetcher = answer(200, [{ code: 'GW-1', report: null }])
    expect(await trackReports(['GW-1'], fetcher)).toEqual([{ code: 'GW-1', report: null }])
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${API_URL}/track`)
    expect(JSON.parse(init.body as string)).toEqual({ codes: ['GW-1'] })
  })
})
