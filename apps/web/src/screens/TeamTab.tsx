import { useEffect, useId, useState } from 'react'
import { ButtonIcon } from '../components/ButtonIcon'
import { Skeleton } from '../components/Skeleton'
import { Applications } from './Applications'
import { StaffError, type Member, type Role, type StaffApi } from '../api/staff'
import { ALL_MEMBERS, filterMembers, teamCounts, type TeamFilter } from '../state/team'
import tone from '../styles/tone.module.css'
import form from './ReportScreen.module.css'
import styles from './TeamTab.module.css'
import { Notice } from '../components/Notice'

/**
 * The Team tab (administrators; ADR 0037, 0094): on the left the members, active or with access
 * removed, filtered by status and role and searched by email; on the right the applications to
 * join them.
 */

const ROLE_LABEL: Record<Role, string> = { administrator: 'Administrator', reviewer: 'Reviewer' }
const ROLE_TONE: Record<Role, string> = { administrator: 'admin', reviewer: 'info' }
const STATUS_LABEL = { active: 'Active', removed: 'Access removed' } as const
const STATUS_TONE = { active: 'go', removed: 'stop' } as const

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' })
    : ''

const messageOf = (error: unknown) =>
  error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'

function MemberRow({
  member,
  you,
  api,
  onChanged,
}: {
  member: Member
  you: boolean
  api: StaffApi
  onChanged: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
      onChanged(done)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const other: Role = member.role === 'administrator' ? 'reviewer' : 'administrator'
  const when = !member.active
    ? 'Can’t sign in'
    : member.last_sign_in_at
      ? `Last signed in ${day(member.last_sign_in_at)}`
      : 'Hasn’t signed in yet'

  return (
    <li className={styles.member} data-status={member.status}>
      <div className={styles.row}>
        <span
          className={`${tone.mark} ${styles.initial}`}
          data-tone={member.active ? ROLE_TONE[member.role] : 'quiet'}
          aria-hidden
        >
          {member.email.charAt(0).toUpperCase()}
        </span>
        <div className={styles.info}>
          <div className={styles.who}>
            <strong>{member.email}</strong>
            {you && <span className={styles.you}>You</span>}
          </div>
          <div className={styles.meta}>
            <span className={tone.badge} data-tone={ROLE_TONE[member.role]}>
              {ROLE_LABEL[member.role]}
            </span>
            <span className={tone.badge} data-tone={STATUS_TONE[member.status]}>
              {STATUS_LABEL[member.status]}
            </span>
            <span className={styles.when}>{when}</span>
          </div>
        </div>
        {!you && (
          <div className={styles.actions}>
            {member.active && (
              <button
                type="button"
                className={tone.button}
                data-tone={ROLE_TONE[other]}
                disabled={busy}
                onClick={() =>
                  void run(
                    () => api.change(member.user_id, other, member.active),
                    `${member.email} is now ${ROLE_LABEL[other].toLowerCase()}.`,
                  )
                }
              >
                Make {ROLE_LABEL[other]}
              </button>
            )}
            <button
              type="button"
              className={tone.button}
              data-tone={member.active ? 'stop' : 'go'}
              disabled={busy}
              onClick={() =>
                void run(
                  () => api.change(member.user_id, member.role, !member.active),
                  member.active
                    ? `${member.email} can no longer sign in.`
                    : `${member.email} can sign in again.`,
                )
              }
            >
              {member.active ? 'Remove Access' : 'Give Access Back'}
            </button>
          </div>
        )}
      </div>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
    </li>
  )
}

export function TeamTab({ api, meEmail }: { api: StaffApi; meEmail: string }) {
  const ids = useId()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [filter, setFilter] = useState<TeamFilter>(ALL_MEMBERS)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let cancelled = false
    api
      .members()
      .then((list) => !cancelled && setMembers(list))
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, version])
  const reload = (message?: string) => {
    setNotice(message ?? null)
    setVersion((v) => v + 1)
  }

  const shown = members ? filterMembers(members, filter) : []
  const counts = members ? teamCounts(members, filter) : null
  const segment = (value: TeamFilter['status'], label: string, n?: number) => (
    <button
      type="button"
      className={styles.segment}
      data-tone={value === 'all' ? 'info' : STATUS_TONE[value]}
      aria-pressed={filter.status === value}
      onClick={() => setFilter({ ...filter, status: value })}
    >
      {label}
      {n !== undefined && <span className={styles.count}>{n}</span>}
    </button>
  )
  const roleOption = (value: TeamFilter['role'], label: string, n?: number) => (
    <option value={value}>{n === undefined ? label : `${label} (${n})`}</option>
  )

  return (
    <div className={styles.columns}>
      <section className={styles.card} data-tone="info" aria-labelledby={`${ids}-members`}>
        <h2 id={`${ids}-members`}>
          <span className={tone.mark} aria-hidden>
            <ButtonIcon name="people" />
          </span>
          Members{members && <span className={styles.total}>{members.length}</span>}
        </h2>
        <div className={styles.filters}>
          <div className={styles.segments} role="group" aria-label="Status">
            {segment('all', 'All', counts?.status.all)}
            {segment('active', 'Active', counts?.status.active)}
            {segment('removed', 'Access removed', counts?.status.removed)}
          </div>
          <div className={styles.find}>
            <label className={styles.search}>
              <span className={styles.hidden}>Search members by email</span>
              <input
                className={form.input}
                type="search"
                placeholder="Search by email"
                value={filter.query}
                onChange={(event) => setFilter({ ...filter, query: event.target.value })}
              />
            </label>
            <select
              className={`${form.input} ${styles.pickRole}`}
              aria-label="Role"
              value={filter.role}
              onChange={(event) =>
                setFilter({ ...filter, role: event.target.value as TeamFilter['role'] })
              }
            >
              {roleOption('all', 'Every role', counts?.role.all)}
              {roleOption('administrator', 'Administrators', counts?.role.administrator)}
              {roleOption('reviewer', 'Reviewers', counts?.role.reviewer)}
            </select>
          </div>
        </div>
        <Notice message={notice} onDone={() => setNotice(null)} />
        {problem && (
          <p className={form.problem} role="alert">
            {problem}
          </p>
        )}
        {!members ? (
          <Skeleton label="Loading the members" shape="table" count={3} />
        ) : shown.length === 0 ? (
          <p className={form.hint}>No members match these filters.</p>
        ) : (
          <ul className={styles.list}>
            {shown.map((m) => (
              <MemberRow
                key={m.user_id}
                member={m}
                you={m.email === meEmail}
                api={api}
                onChanged={reload}
              />
            ))}
          </ul>
        )}
      </section>
      <div className={styles.applications}>
        <Applications api={api} onApproved={() => reload()} />
      </div>
    </div>
  )
}
