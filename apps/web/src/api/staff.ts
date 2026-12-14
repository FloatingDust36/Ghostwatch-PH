import type { PageLine } from '../ocr/positions'
import type { PublishedEntry } from '../data'
import type { DocumentFinding, DocumentNote } from './documents'
import { API_URL } from './reports'
import type { ReportStatus } from './reports'

/** The staff API (apps/api/src/ghostwatch_api/staff.py), called with the signed-in token. */
export type Role = 'reviewer' | 'administrator'

export interface Me {
  email: string
  role: Role
}

export interface QueueItem {
  id: number
  sent_at: string
  status: ReportStatus
  place_name: string | null
  contract_id: string | null
  excerpt: string
  photos: number
  /** When it last changed (decided reports only). */
  changed_at?: string
}

/** Which reports the list shows: those waiting for a reviewer, or decided ones looked back at. */
export type ReportFilter = 'waiting' | 'published' | 'not_published' | 'closed' | 'all'

export interface OpenedReport {
  id: number
  sent_at: string
  status: ReportStatus
  body: string
  latitude: number
  longitude: number
  place_name: string | null
  contract_id: string | null
  /** The suggested project (ADR 0027), or null when no candidate was clearly ahead. */
  matched_contract_id: string | null
  match_confidence: number | null
  match_candidates: Candidate[]
  photos: { position: number; content_type: string; url: string }[]
  history: { status: ReportStatus; reason: string | null; at: string }[]
  /** What the public sees, once published. */
  published: {
    body: string
    place_name: string | null
    contract_id: string | null
    photo_paths: string[]
    published_at: string
  } | null
}

/** A project near the report's pin, as the matching rules scored it. */
export interface Candidate {
  contract_id: string
  description: string
  category: string
  status: string
  distance_km: number
  score: number
}

/** removed: access taken away. */
export type MemberStatus = 'active' | 'removed'

export interface Member {
  user_id: string
  email: string
  role: Role
  active: boolean
  since: string
  status: MemberStatus
  last_sign_in_at: string | null
}

/** An approval's email, with the link to set a password: sent, or the link to pass on, with why. */
export type Invited =
  | { user_id: string; emailed: true }
  | { user_id: string; emailed: false; reason: string; invite_link: string }

export interface AuditEntry {
  id: number
  at: string
  action: string
  report_id: number | null
  details: Record<string, unknown>
  /** Null when the watcher's account was deleted. */
  actor: string | null
  actor_email: string | null
}

export type RejectReason =
  'names_person' | 'not_public_works' | 'duplicate' | 'not_enough_detail' | 'own'

export const REJECT_REASONS: Record<RejectReason, string> = {
  names_person: 'It names or shows a private person',
  not_public_works: 'It isn’t about a public works project',
  duplicate: 'It repeats a report already sent',
  not_enough_detail: 'Not enough detail to check',
  own: 'Another reason (write it)',
}

/** The admin screen's projects (A17, docs/specs/A17-import-run-publish.md). */
export type WorkingState = 'ready' | 'queued' | 'running' | 'draft' | 'failed' | 'published'
export type Comparison = 'new' | 'changed' | 'unchanged'
export type DocType = DocumentFinding['doc_type']
export type ReviewStatus = 'new' | 'accepted' | 'dismissed'

export interface WorkingItem {
  contract_id: string
  comparison: Comparison
  description: string | null
  state: WorkingState
  updated_at: string
  red_flags: number
  /** What changed against the map's data, in words (fetched projects). */
  changes?: string[]
  /** For a draft: how many red flags, findings and checks are still to check (none: ready to publish). */
  pending?: number
}

/** A fetched project's record beside the one the map was built from, one way of writing each. */
export interface RecordComparison {
  contract_id: string
  on_map: boolean
  map: Record<string, unknown> | null
  dpwh: Record<string, unknown>
  /** The columns that differ (none when the project isn't on the map). */
  differs: string[]
}

export interface WorkingSet {
  projects: WorkingItem[]
  /** When an administrator's page last looked for runs (none open when this is old or null). */
  worker_seen_at: string | null
}

/** A fetch from DPWH, run by the tool on DPWH's page (ADR 0050): how far it got. */
export interface FetchState {
  id: number
  started_at: string
  expires_at: string
  last_page: number
  /** The page being checked, how many of its projects are done, and how many it holds. */
  page: number
  page_done: number
  page_size: number
  total_pages: number | null
  total_projects: number | null
  read: number
  /** Records checked against the map's data. */
  checked: number
  new: number
  changed: number
  unchanged: number
  imported: number
  last_at: string | null
  stopped: string | null
}

/** What broke in the API (ADR 0098). Nothing read from the request is kept. */
export interface ApiError {
  id: number
  at: string
  /** The route's pattern, "/staff/runs/{run_id}/record". */
  route: string
  method: string
  /** The exception's class, e.g. "KeyError". */
  kind: string
  message: string | null
  trace: string | null
  run_id: number | null
  build_id: number | null
}

export interface RunStep {
  position: number
  name: string
  status: 'done' | 'warning' | 'failed' | 'skipped'
  summary: string
  detail: Record<string, unknown>
  finished_at: string
}

/** A document as a run read it: a finding, or why it wasn't read. */
export type DraftDocument = Omit<
  DocumentFinding,
  'status' | 'red_flags' | 'reader' | 'checked_at'
> & {
  status: DocumentFinding['status'] | 'not_fetched'
  reason?: string
  read_from?: string
  /** How many pages the document has. */
  pages?: number
  /** The pages the AI read, by their numbers (from 1), and the ones it did not. */
  read_pages?: number[]
  not_read?: number[]
  reader?: string | null
  red_flags?: DocumentNote[]
  checked_at?: string
}

export interface Review {
  status: ReviewStatus
  reviewed_at: string
  reviewed_by: string | null
}

export interface WorkingProject {
  contract_id: string
  comparison: Comparison
  description: string | null
  state: WorkingState
  draft: { entry: PublishedEntry; documents: DraftDocument[] } | null
  updated_at: string
  published_at: string | null
  run: {
    id: number
    state: 'queued' | 'running' | 'done' | 'failed'
    requested_at: string
    started_at: string | null
    finished_at: string | null
    error: string | null
    steps: RunStep[]
  } | null
  reviews: Record<string, Review>
  uploaded_documents: DocType[]
  worker_seen_at: string | null
}

/** What a run does next (the API decides; the page only follows). */
export type RunNext =
  | { step: 'record' | 'review' | 'finish' | 'done' | 'stopped' }
  | { step: 'photos'; photos: { url: string }[] }
  | { step: 'document'; doc_type: DocType }
  | { step: 'read_pages'; doc_type: DocType; pages: number[] }

/** An application to be a watcher (A23). */
export interface Application {
  id: number
  name: string
  email: string
  /** Their city or municipality. */
  place: string
  reason: string
  status: 'received' | 'approved' | 'declined'
  decline_reason: string | null
  created_at: string
  decided_at: string | null
}

export type DeclineReason = 'not_enough_detail' | 'enough_watchers' | 'duplicate' | 'own'

/** The ready reasons, as the applicant reads them (apps/api applications.py). */
export const DECLINE_REASONS: Record<Exclude<DeclineReason, 'own'>, string> = {
  not_enough_detail:
    'We couldn’t tell enough from your application. You’re welcome to apply again and tell us a bit more.',
  enough_watchers: 'We aren’t adding more watchers right now.',
  duplicate: 'We already have another application from you.',
}

export class StaffError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function staffApi(token: string, fetcher = fetch) {
  const send = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> => {
    let response: Response
    // Files go as a form; everything else as JSON.
    const isForm = body instanceof FormData
    try {
      response = await fetcher(`${API_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(isForm ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      })
    } catch {
      throw new StaffError('The service can’t be reached. Check your connection.', 0)
    }
    if (!response.ok) {
      let message = 'Something went wrong. Please try again.'
      try {
        const detail = ((await response.json()) as { detail?: unknown }).detail
        if (typeof detail === 'string') message = detail
      } catch {
        // keep the general message
      }
      throw new StaffError(message, response.status)
    }
    return response
  }
  const call = async <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> =>
    (await (await send(method, path, body)).json()) as T
  return {
    session: () => call<Me>('POST', '/staff/session'),
    queue: () => call<QueueItem[]>('GET', '/staff/queue'),
    /** Reports by status, newest first: decided ones, to look back at. */
    reports: (status: Exclude<ReportFilter, 'waiting'>) =>
      call<QueueItem[]>('GET', `/staff/reports?status=${status}`),
    open: (id: number) => call<OpenedReport>('GET', `/staff/reports/${id}`),
    publish: (
      id: number,
      decision: {
        body: string
        place_name: string | null
        photos: number[]
        contract_id: string | null
      },
    ) => call<{ status: string }>('POST', `/staff/reports/${id}/publish`, decision),
    reject: (id: number, reason: RejectReason, text?: string) =>
      call<{ status: string }>('POST', `/staff/reports/${id}/reject`, { reason, text }),
    applications: () => call<Application[]>('GET', '/staff/applications'),
    approveApplication: (id: number) => call<Invited>('POST', `/staff/applications/${id}/approve`),
    declineApplication: (id: number, reason: DeclineReason, text?: string) =>
      call<{ status: string }>('POST', `/staff/applications/${id}/decline`, { reason, text }),
    members: () => call<Member[]>('GET', '/staff/members'),
    change: (userId: string, role: Role, active: boolean) =>
      call<{ role: Role; active: boolean }>('POST', `/staff/members/${userId}`, { role, active }),
    /** The audit log, newest first: `limit` entries older than `before`, filtered. */
    audit: (q: {
      before?: number
      limit: number
      kind: string
      who?: string | null
      from?: string
      to?: string
    }) => {
      const params = new URLSearchParams({ limit: String(q.limit), kind: q.kind })
      if (q.before) params.set('before', String(q.before))
      if (q.who) params.set('who', q.who)
      if (q.from) params.set('from', q.from)
      if (q.to) params.set('to', q.to)
      return call<AuditEntry[]>('GET', `/staff/audit?${params}`)
    },
    /** The newest errors; `before` is the last id of the page before. */
    errors: (before?: number, limit = 50) =>
      call<ApiError[]>('GET', `/staff/errors?limit=${limit}${before ? `&before=${before}` : ''}`),
    projects: () => call<WorkingSet>('GET', '/staff/projects'),
    /** A new fetch, and its key (shown once). */
    startFetch: () =>
      call<{ fetch_id: number; key: string; expires_at: string }>('POST', '/staff/dpwh/fetches'),
    latestFetch: () => call<FetchState | null>('GET', '/staff/dpwh/fetches/latest'),
    /** The record DPWH answered for a fetched project, as JSON to read. */
    fetchedRecord: async (id: string) =>
      (await send('GET', `/staff/projects/${encodeURIComponent(id)}/record`)).blob(),
    comparison: (id: string) =>
      call<RecordComparison>('GET', `/staff/projects/${encodeURIComponent(id)}/comparison`),
    run: (ids: string[]) =>
      call<{ queued: number }>('POST', '/staff/projects/run', { contract_ids: ids }),
    project: (id: string) =>
      call<WorkingProject>('GET', `/staff/projects/${encodeURIComponent(id)}`),
    uploadDocument: (id: string, docType: DocType, files: File[]) => {
      const form = new FormData()
      for (const file of files) form.append('file', file)
      return call<{ doc_type: DocType; sha256: string }>(
        'POST',
        `/staff/projects/${encodeURIComponent(id)}/documents/${docType}`,
        form,
      )
    },
    review: (id: string, flagKey: string, status: ReviewStatus) =>
      call<{ flag_key: string; status: ReviewStatus }>(
        'POST',
        `/staff/projects/${encodeURIComponent(id)}/reviews`,
        { flag_key: flagKey, status },
      ),
    /** A page of a reviewed document, from the same file the review read. */
    documentPage: async (id: string, docType: DocType, index: number) =>
      (
        await send(
          'GET',
          `/staff/projects/${encodeURIComponent(id)}/documents/${docType}/pages/${index}`,
        )
      ).blob(),
    publishProject: (id: string) =>
      call<{ status: string }>('POST', `/staff/projects/${encodeURIComponent(id)}/publish`),
    // Runs, driven by this page (ADR 0031).
    takeRun: () =>
      call<{ run: { run_id: number; contract_id: string } | null }>('POST', '/staff/runs/take'),
    nextStep: (run: number) => call<RunNext>('GET', `/staff/runs/${run}/next`),
    runRecord: (run: number) => call<RunNext>('POST', `/staff/runs/${run}/record`),
    runReview: (run: number) => call<RunNext>('POST', `/staff/runs/${run}/review`),
    runPhotos: (run: number, pictures: string[]) =>
      call<RunNext>('POST', `/staff/runs/${run}/photos`, { pictures }),
    runDocument: (run: number, docType: DocType) =>
      call<RunNext>('POST', `/staff/runs/${run}/documents/${docType}`),
    runPage: async (run: number, docType: DocType, index: number) =>
      (await send('GET', `/staff/runs/${run}/documents/${docType}/pages/${index}`)).blob(),
    runText: (run: number, docType: DocType, pages: string[], lines: PageLine[][]) =>
      call<RunNext>('POST', `/staff/runs/${run}/documents/${docType}/text`, { pages, lines }),
    runFinish: (run: number) => call<RunNext>('POST', `/staff/runs/${run}/finish`),
  }
}

export type StaffApi = ReturnType<typeof staffApi>
