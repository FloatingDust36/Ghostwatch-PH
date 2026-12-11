import { useEffect, useId, useState, type FormEvent } from 'react'
import { Skeleton } from '../components/Skeleton'
import { Applications } from './Applications'
import { StaffError, type Invited, type Member, type Role, type StaffApi } from '../api/staff'
import page from '../components/Page.module.css'
import { ALL_MEMBERS, filterMembers, teamCounts, type TeamFilter } from '../state/team'
import form from './ReportScreen.module.css'
import styles from './TeamTab.module.css'
import { Busy } from '../components/Busy'
import { Notice } from '../components/Notice'

/**
 * The Team tab (administrators; ADR 0037): invite someone by email, and the members by status
 * (invited, active, access removed), filtered by status and role and searched by email.
 */

const ROLE_LABEL: Record<Role, string> = { administrator: 'Administrator', reviewer: 'Reviewer' }
const STATUS_LABEL = { invited: 'Invited', active: 'Active', removed: 'Access removed' } as const

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' })
    : ''

const messageOf = (error: unknown) =>
  error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'

/** The one-time link to pass on, when an invite email couldn't be sent. */
function LinkToPassOn({
  email,
  sent,
}: {
  email: string
  sent: Extract<Invited, { emailed: false }>
}) {
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.fallback} role="status">
      <p>
        <strong>The email couldn’t be sent.</strong> {sent.reason} Send this one-time link to{' '}
        <strong>{email}</strong> another way (it works once, for 24 hours):
      </p>
      <input className={form.input} readOnly value={sent.invite_link} aria-label="Invite link" />
      <button
        type="button"
        className={page.secondary}
        onClick={() => {
          void navigator.clipboard?.writeText(sent.invite_link)
          setCopied(true)
        }}
      >
        Copy the Link
      </button>
      <Notice message={copied ? 'Link copied.' : null} onDone={() => setCopied(false)} />
    </div>
  )
}

function InviteForm({ api, onInvited }: { api: StaffApi; onInvited: (message?: string) => void }) {
  const ids = useId()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('reviewer')
  const [busy, setBusy] = useState(false)
  // The link to pass on, when the invite email couldn't be sent.
  const [unsent, setUnsent] = useState<{
    email: string
    sent: Extract<Invited, { emailed: false }>
  } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    const to = email.trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(to)) return setProblem('Enter a valid email address.')
    setBusy(true)
    setProblem(null)
    setUnsent(null)
    try {
      const sent = await api.invite(to, role)
      if (!sent.emailed) setUnsent({ email: to, sent })
      setEmail('')
      onInvited(sent.emailed ? `Invite sent to ${to}.` : undefined)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={styles.card} onSubmit={invite} noValidate>
      <h2>Invite Someone</h2>
      <p className={form.hint}>
        They get an email with a link to choose a password and join. The link works once, for 24
        hours.
      </p>
      <label className={form.label} htmlFor={`${ids}-email`}>
        Email
      </label>
      <input
        id={`${ids}-email`}
        className={form.input}
        type="email"
        inputMode="email"
        autoComplete="off"
        placeholder="name@example.com"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <fieldset className={styles.roles}>
        <legend className={form.label}>Role</legend>
        {(['reviewer', 'administrator'] as Role[]).map((r) => (
          <label key={r} className={styles.role} data-checked={role === r}>
            <input
              type="radio"
              name={`${ids}-role`}
              value={r}
              checked={role === r}
              onChange={() => setRole(r)}
            />
            <span>
              <strong>{ROLE_LABEL[r]}</strong>
              <span>
                {r === 'reviewer'
                  ? 'Reviews citizen reports and red flags.'
                  : 'Also runs projects, publishes, and manages the team.'}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary} disabled={busy || !email.trim()}>
        {busy ? <Busy>Sending…</Busy> : 'Send Invite'}
      </button>
      {unsent && <LinkToPassOn email={unsent.email} sent={unsent.sent} />}
    </form>
  )
}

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
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [link, setLink] = useState<Extract<Invited, { emailed: false }> | null>(null)
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setProblem(null)
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'emailed' in result && !result.emailed) {
        setLink(result as Extract<Invited, { emailed: false }>)
      } else {
        onChanged(done)
      }
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }
  const other: Role = member.role === 'administrator' ? 'reviewer' : 'administrator'
  const when =
    member.status === 'invited'
      ? member.link_expired
        ? `Invited ${day(member.invited_at)} · the link has expired`
        : `Invited ${day(member.invited_at)}`
      : member.status === 'active'
        ? `Last signed in ${day(member.last_sign_in_at)}`
        : 'Can’t sign in'

  return (
    <li className={styles.member} data-status={member.status}>
      <div className={styles.row}>
        <div className={styles.info}>
          <div className={styles.who}>
            <strong>{member.email}</strong>
            {you && <span className={styles.you}>You</span>}
          </div>
          <div className={styles.meta}>
            <span>{ROLE_LABEL[member.role]}</span>
            <span
              className={styles.badge}
              data-status={member.status}
              data-expired={member.link_expired}
            >
              {STATUS_LABEL[member.status]}
            </span>
            <span className={styles.when}>{when}</span>
          </div>
        </div>
        {!you && (
          <div className={styles.actions}>
            {member.status === 'invited' &&
              (confirming ? (
                <>
                  <span className={styles.ask}>Cancel this invite?</span>
                  <button
                    type="button"
                    className={styles.danger}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api.cancelInvite(member.user_id),
                        `Invite to ${member.email} cancelled.`,
                      )
                    }
                  >
                    Yes, Cancel It
                  </button>
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => setConfirming(false)}
                  >
                    Keep It
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.action}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api.resendInvite(member.user_id),
                        `Invite sent again to ${member.email}.`,
                      )
                    }
                  >
                    {busy ? <Busy>Sending…</Busy> : 'Resend Invite'}
                  </button>
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => setConfirming(true)}
                  >
                    Cancel Invite
                  </button>
                </>
              ))}
            {member.status !== 'invited' && (
              <>
                {member.status === 'active' && (
                  <button
                    type="button"
                    className={styles.action}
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
                  className={styles.action}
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
              </>
            )}
          </div>
        )}
      </div>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      {link && <LinkToPassOn email={member.email} sent={link} />}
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
      <div className={styles.wide}>
        <Applications api={api} onApproved={() => reload()} />
      </div>
      <InviteForm api={api} onInvited={reload} />
      <section className={styles.card} aria-labelledby={`${ids}-members`}>
        <h2 id={`${ids}-members`}>
          Members{members && <span className={styles.total}>{members.length}</span>}
        </h2>
        <div className={styles.filters}>
          <div className={styles.segments} role="group" aria-label="Status">
            {segment('all', 'All', counts?.status.all)}
            {segment('active', 'Active', counts?.status.active)}
            {segment('invited', 'Invited', counts?.status.invited)}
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
    </div>
  )
}
