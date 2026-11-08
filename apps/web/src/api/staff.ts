import { API_URL } from './reports'
import type { ReportKind, ReportStatus } from './reports'

/** The staff API (apps/api/src/ghostwatch_api/staff.py), called with the signed-in token. */
export type Role = 'investigator' | 'administrator'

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
  kind: ReportKind | null
  excerpt: string
  photos: number
}

export interface OpenedReport {
  id: number
  sent_at: string
  status: ReportStatus
  body: string
  latitude: number
  longitude: number
  place_name: string | null
  contract_id: string | null
  kind: ReportKind | null
  /** The suggested project (ADR 0027), or null when no candidate was clearly ahead. */
  matched_contract_id: string | null
  match_confidence: number | null
  match_candidates: Candidate[]
  photos: { position: number; content_type: string; url: string }[]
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

export interface Member {
  user_id: string
  email: string
  role: Role
  active: boolean
  since: string
}

export interface AuditEntry {
  id: number
  at: string
  action: string
  report_id: number | null
  details: Record<string, unknown>
  actor: string | null
  actor_email: string | null
}

export type RejectReason = 'names_person' | 'not_public_works' | 'duplicate' | 'not_enough_detail'

export const REJECT_REASONS: Record<RejectReason, string> = {
  names_person: 'It names or shows a private person',
  not_public_works: 'It isn’t about a public works project',
  duplicate: 'It repeats a report already sent',
  not_enough_detail: 'Not enough detail to check',
}

export class StaffError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export function staffApi(token: string, fetcher = fetch) {
  const call = async <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => {
    let response: Response
    try {
      response = await fetcher(`${API_URL}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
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
    return (await response.json()) as T
  }
  return {
    session: () => call<Me>('POST', '/staff/session'),
    queue: () => call<QueueItem[]>('GET', '/staff/queue'),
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
    reject: (id: number, reason: RejectReason) =>
      call<{ status: string }>('POST', `/staff/reports/${id}/reject`, { reason }),
    members: () => call<Member[]>('GET', '/staff/members'),
    invite: (email: string, role: Role) =>
      call<{ user_id: string; invite_link: string }>('POST', '/staff/members', { email, role }),
    change: (userId: string, role: Role, active: boolean) =>
      call<{ role: Role; active: boolean }>('POST', `/staff/members/${userId}`, { role, active }),
    audit: (before?: number) =>
      call<AuditEntry[]>('GET', `/staff/audit${before ? `?before=${before}` : ''}`),
  }
}

export type StaffApi = ReturnType<typeof staffApi>
