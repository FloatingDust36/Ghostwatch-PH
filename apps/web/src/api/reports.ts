/**
 * The reports API (apps/api): sending a report and tracking it by code. Spec:
 * docs/specs/A12-B8-reports.md. The address comes from VITE_API_URL in deployed builds.
 */
export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://127.0.0.1:8000'

export type ReportStatus = 'received' | 'under_review' | 'published' | 'not_published' | 'closed'

export const STATUS_LABELS: Record<ReportStatus, string> = {
  received: 'Received',
  under_review: 'Under review',
  published: 'Published',
  not_published: 'Not published',
  closed: 'Closed',
}

/** The color each status takes, wherever it shows (design.md: Color by Meaning). */
export const STATUS_TONES: Record<ReportStatus, string> = {
  received: 'wait',
  under_review: 'info',
  published: 'go',
  not_published: 'stop',
  closed: 'quiet',
}

export interface NewReport {
  body: string
  latitude: number
  longitude: number
  placeName: string | null
  contractId: string | null
  photos: File[]
}

export interface TrackedReport {
  status: ReportStatus
  sent_at: string
  /** The project the report seems to be about, or null: a reviewer matches it. */
  matched_contract_id: string | null
  history: { status: ReportStatus; reason: string | null; at: string }[]
  published: {
    /** The published report's id (the map shows the reporter's own first). */
    report_id: number
    body: string
    place_name: string | null
    contract_id: string | null
    photo_paths: string[]
    published_at: string
  } | null
}

/** The API said no, with a message meant for the person (or the network failed). */
export class ReportError extends Error {}

async function detail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown }
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // not JSON: fall through to the general message
  }
  return 'The report couldn’t be sent. Please try again.'
}

/** What sending returns: the code (shown once) and the project the report seems to be about, or
 * null when a reviewer will match it (ADR 0027). */
export interface Sent {
  code: string
  match: { contract_id: string; description: string } | null
}

export async function sendReport(report: NewReport, fetcher = fetch): Promise<Sent> {
  const form = new FormData()
  form.set('body', report.body)
  form.set('latitude', String(report.latitude))
  form.set('longitude', String(report.longitude))
  if (report.placeName) form.set('place_name', report.placeName)
  if (report.contractId) form.set('contract_id', report.contractId)
  for (const photo of report.photos) form.append('photo', photo)
  let response: Response
  try {
    response = await fetcher(`${API_URL}/reports`, { method: 'POST', body: form })
  } catch {
    throw new ReportError('The report couldn’t be sent: check your connection and try again.')
  }
  if (response.status !== 201) throw new ReportError(await detail(response))
  return (await response.json()) as Sent
}

/** A report's status and history by its code, or null if no report has that code. */
export async function trackReport(code: string, fetcher = fetch): Promise<TrackedReport | null> {
  let response: Response
  try {
    response = await fetcher(`${API_URL}/track/${encodeURIComponent(code.trim())}`)
  } catch {
    throw new ReportError('Couldn’t check the report: check your connection and try again.')
  }
  if (response.status === 404) return null
  if (!response.ok) throw new ReportError(await detail(response))
  return (await response.json()) as TrackedReport
}

/** Several codes at once (My reports): each with its report, or null if none has that code. */
export async function trackReports(
  codes: string[],
  fetcher = fetch,
): Promise<{ code: string; report: TrackedReport | null }[]> {
  let response: Response
  try {
    response = await fetcher(`${API_URL}/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codes }),
    })
  } catch {
    throw new ReportError('Couldn’t check your reports: check your connection.')
  }
  if (!response.ok) throw new ReportError(await detail(response))
  return (await response.json()) as { code: string; report: TrackedReport | null }[]
}
