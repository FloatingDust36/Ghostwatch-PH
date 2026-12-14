import { REJECT_REASONS, type AuditEntry, type RejectReason } from '../api/staff'
import { documentName, RED_FLAG_LABELS } from '../format/redFlags'
import { FACT_LABELS } from '../format/facts'

/**
 * The audit log, readable (A12-B8 spec item 7): each entry as one sentence, grouped by day, and
 * the filters it is read with. The server filters; this only words what comes back.
 */

export type AuditKind = 'everything' | 'reports' | 'projects' | 'team' | 'sign_ins'

export const AUDIT_KINDS: Record<AuditKind, string> = {
  everything: 'Everything',
  reports: 'Reports',
  projects: 'Projects',
  team: 'Team',
  sign_ins: 'Sign-ins',
}

export interface AuditFilter {
  kind: AuditKind
  who: string | null // a watcher's user id
  from: string // YYYY-MM-DD, or ''
  to: string
}

export const WHOLE_LOG: AuditFilter = { kind: 'everything', who: null, from: '', to: '' }

const ROLE = { administrator: 'Administrator', reviewer: 'Reviewer' } as Record<string, string>
const A_ROLE = { administrator: 'an administrator', reviewer: 'a reviewer' } as Record<
  string,
  string
>
/** What a check of a finding did, for the log (the stored values are `accepted` and `dismissed`). */
const CHECKED: Record<string, string> = {
  accepted: 'Confirmed',
  dismissed: 'Rejected',
  new: 'Cleared the check of',
}

const COMPARISON: Record<string, string> = {
  new: 'new',
  changed: 'changed since the current data',
  unchanged: 'same as the current data',
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "A, B, and C", or the first three "and 4 more". */
function listOf(items: unknown): string {
  const all = Array.isArray(items) ? items.map(String) : []
  if (all.length <= 3) {
    return all.length < 3 ? all.join(' and ') : `${all[0]}, ${all[1]}, and ${all[2]}`
  }
  return `${all.slice(0, 3).join(', ')}, and ${all.length - 3} more`
}

/** What a mark was on, from its review key: `ai:n`, `photo:n`, `doc_type:n`, or, in older
 * entries, a red flag's `code:component:field`. */
function flagName(key: string): string {
  const [first] = key.split(':')
  if (first === 'ai') return 'an AI finding'
  if (first === 'photo') return 'a photo finding'
  const label = (RED_FLAG_LABELS as Record<string, string>)[first ?? '']
  return label ? `“${label}”` : `a finding in the ${documentName(first ?? '')}`
}

/** What happened, in one sentence (who did it is shown beside it). */
export function describe(entry: AuditEntry): string {
  const d = entry.details as Record<string, unknown>
  const report = entry.report_id === null ? 'a report' : `report #${entry.report_id}`
  const project = String(d.contract_id ?? '')
  const email = String(d.email ?? 'someone')
  switch (entry.action) {
    case 'sign_in':
      return 'Signed in'
    case 'open_report':
      return `Opened ${report}`
    case 'publish_report': {
      const notes = [
        d.text_edited ? 'text edited' : null,
        Number(d.photos_published) > 0 ? plural(Number(d.photos_published), 'photo') : null,
        d.contract_id ? `linked to ${project}` : null,
      ].filter(Boolean)
      return `Published ${report}${notes.length ? ` (${notes.join(', ')})` : ''}`
    }
    case 'reject_report': {
      // The sentence the reporter was told (a preset's, or the reviewer's own words).
      const told = typeof d.reason === 'string' ? d.reason : null
      const reason = REJECT_REASONS[told as RejectReason] ?? told?.replace(/\.$/, '')
      return `Didn’t publish ${report}${reason ? `: ${lowerFirst(reason)}` : ''}`
    }
    case 'set_staff': {
      const role = String(d.role)
      const was = d.was as { role: string; active: boolean } | null | undefined
      if (was === undefined) {
        // Recorded before team changes kept what came before.
        return `Set ${email} as ${ROLE[role] ?? role}${d.active ? '' : ', without access'}`
      }
      if (was === null) return `Added ${email} as ${ROLE[role] ?? role}`
      if (was.active && !d.active) return `Removed access for ${email}`
      if (!was.active && d.active) {
        return `Gave access back to ${email}${was.role !== role ? ` as ${ROLE[role] ?? role}` : ''}`
      }
      if (was.role !== role) return `Made ${email} ${A_ROLE[role] ?? role}`
      return `Saved ${email} with no changes`
    }
    case 'approve_application':
      return `Approved the watcher application from ${email}`
    case 'decline_application':
      return `Declined the watcher application from ${email}`
    case 'resend_invite':
      return `Sent the invite to ${email} again`
    case 'cancel_invite':
      return `Cancelled the invite to ${email}`
    case 'import_project': {
      const how = COMPARISON[String(d.comparison)]
      return `Imported project ${project}${how ? ` (${how})` : ''}`
    }
    case 'start_fetch':
      return 'Started a fetch from DPWH (in their browser)'
    case 'add_current_projects': {
      // No longer done; older entries still read.
      const n = Array.isArray(d.contract_ids) ? d.contract_ids.length : 0
      return `Added ${plural(n, 'project')} from the current data: ${listOf(d.contract_ids)}`
    }
    case 'queue_runs': {
      const n = Array.isArray(d.contract_ids) ? d.contract_ids.length : 0
      return `Started ${n === 1 ? 'a run' : `${n} runs`} for ${listOf(d.contract_ids)}`
    }
    case 'upload_document':
      return `Uploaded the ${documentName(String(d.doc_type))} for ${project}`
    case 'review_flag':
      return `${CHECKED[String(d.status)] ?? 'Cleared the check of'} ${flagName(String(d.flag_key ?? ''))} on ${project}`
    case 'check_fact': {
      const fact = FACT_LABELS[String(d.fact)] ?? String(d.fact)
      return `Checked the AI’s ${lowerFirst(fact)} in the ${documentName(String(d.doc_type))} for ${project}: ${String(d.verdict)}`
    }
    case 'publish_project':
      return `Published project ${project}`
    case 'build_map':
      return 'Built the map’s files (the daily build)'
    default:
      return entry.action.charAt(0).toUpperCase() + entry.action.slice(1).replaceAll('_', ' ')
  }
}

/** The color of an entry's dot: what kind of thing happened (design.md: Color by Meaning). */
export function toneOf(entry: AuditEntry): string {
  const d = entry.details as { active?: boolean; was?: { active: boolean } | null; status?: string }
  switch (entry.action) {
    case 'publish_report':
    case 'publish_project':
    case 'approve_application':
      return 'go'
    case 'reject_report':
    case 'decline_application':
    case 'cancel_invite':
      return 'stop'
    case 'set_staff':
      if (d.active === false) return 'stop'
      return d.was === null || d.was?.active === false ? 'go' : 'admin'
    case 'open_report':
    case 'review_flag':
    case 'check_fact':
      return 'wait'
    case 'sign_in':
      return 'quiet'
    default:
      return 'info'
  }
}

/**
 * The audit log records Philippine watchers acting on Philippine infrastructure, so its days and
 * times are Philippine ones wherever the log is read. The Philippines keeps UTC+8 all year, with no
 * daylight saving, so a day here is always 24 hours long.
 */
const MANILA = 'Asia/Manila'
const DAY = 24 * 60 * 60 * 1000

/** A date as "2026-11-13" in Philippine time. */
export const dayKey = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)

/** "Today", "Yesterday", or "Wed, Nov 11, 2026" (Philippine time). */
export function dayLabel(iso: string, now = new Date()): string {
  const day = dayKey(new Date(iso))
  if (day === dayKey(now)) return 'Today'
  if (day === dayKey(new Date(now.getTime() - DAY))) return 'Yesterday'
  return new Date(iso).toLocaleDateString('en-PH', {
    timeZone: MANILA,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** The entries in days, newest first, as they came. */
export function byDay(entries: readonly AuditEntry[], now = new Date()) {
  const days: { label: string; entries: AuditEntry[] }[] = []
  for (const entry of entries) {
    const label = dayLabel(entry.at, now)
    if (days.at(-1)?.label === label) days.at(-1)!.entries.push(entry)
    else days.push({ label, entries: [entry] })
  }
  return days
}

/** "1:33 AM" in Philippine time. */
export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-PH', {
    timeZone: MANILA,
    hour: 'numeric',
    minute: '2-digit',
  })
