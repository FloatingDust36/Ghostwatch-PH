import type { Session } from '@supabase/supabase-js'
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { KIND_LABELS, STATUS_LABELS } from '../api/reports'
import {
  REJECT_REASONS,
  StaffError,
  staffApi,
  type AuditEntry,
  type Me,
  type Member,
  type OpenedReport,
  type QueueItem,
  type RejectReason,
  type Role,
  type StaffApi,
} from '../api/staff'
import { arrivedToSetPassword, supabase } from '../api/supabase'
import page from '../components/Page.module.css'
import { ReportListControls } from '../components/ReportListControls'
import { PageBar } from '../components/PageBar'
import { shortDate } from '../format/timeline'
import { searchAndSort, type ReportSort } from '../state/reportList'
import { useTheme } from '../theme/useTheme'
import { ProjectRun, ProjectsArea, ProjectsTab } from './AdminProjects'
import { EvaluationTab } from './Evaluation'
import form from './ReportScreen.module.css'
import styles from './StaffScreen.module.css'

/**
 * Watchers only (ADR 0036): sign in, then moderate reports (and, for administrators, manage the team and read
 * the audit log). Spec: docs/specs/A12-B8-reports.md (4, 5, 7, 9). The server checks every request;
 * nothing here grants access by itself.
 */
export function StaffScreen() {
  const { theme, toggle } = useTheme()
  const { session, ready } = useSession()
  const [passwordSet, setPasswordSet] = useState(!arrivedToSetPassword)
  return (
    <div className={page.page}>
      <PageBar theme={theme} onToggleTheme={toggle}>
        {session && (
          <button
            type="button"
            className={page.secondary}
            onClick={() => void supabase().auth.signOut()}
          >
            Sign out
          </button>
        )}
      </PageBar>
      <main className={form.main}>
        <h1 className={form.title}>Watchers</h1>
        {!ready ? (
          <p className={form.hint}>Checking your session…</p>
        ) : !session ? (
          <SignIn />
        ) : !passwordSet ? (
          <SetPassword onDone={() => setPasswordSet(true)} />
        ) : (
          <StaffHome token={session.access_token} />
        )}
      </main>
    </div>
  )
}

function useSession() {
  const [state, setState] = useState<{ session: Session | null; ready: boolean }>({
    session: null,
    ready: false,
  })
  useEffect(() => {
    const auth = supabase().auth
    void auth.getSession().then(({ data }) => setState({ session: data.session, ready: true }))
    const { data } = auth.onAuthStateChange((_event, session) => setState({ session, ready: true }))
    return () => data.subscription.unsubscribe()
  }, [])
  return state
}

function SignIn() {
  const ids = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const { error } = await supabase().auth.signInWithPassword({ email, password })
    setBusy(false)
    setProblem(error ? 'That email and password don’t match a watcher account.' : null)
  }
  return (
    <form className={styles.card} onSubmit={submit}>
      <h2>Sign in</h2>
      <p className={form.hint}>For GhostWatch staff. Accounts are created by an administrator.</p>
      <label className={form.label} htmlFor={`${ids}-email`}>
        Email
      </label>
      <input
        id={`${ids}-email`}
        className={form.input}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <label className={form.label} htmlFor={`${ids}-password`}>
        Password
      </label>
      <input
        id={`${ids}-password`}
        className={form.input}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary} disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}

/** After an invite (or reset) link: choose the password for later sign-ins. */
function SetPassword({ onDone }: { onDone: () => void }) {
  const ids = useId()
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (password.length < 10) return setProblem('Use at least 10 characters.')
    const { error } = await supabase().auth.updateUser({ password })
    if (error) return setProblem('The password couldn’t be saved. Try a different one.')
    onDone()
  }
  return (
    <form className={styles.card} onSubmit={submit}>
      <h2>Choose your password</h2>
      <p className={form.hint}>You’ll use it with your email to sign in from now on.</p>
      <label className={form.label} htmlFor={`${ids}-new`}>
        New password
      </label>
      <input
        id={`${ids}-new`}
        className={form.input}
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary}>
        Save password
      </button>
    </form>
  )
}

type Tab = 'queue' | 'projects' | 'evaluation' | 'team' | 'audit'
const TAB_LABELS: Record<Tab, string> = {
  queue: 'Reports to review',
  projects: 'Projects',
  evaluation: 'Evaluation',
  team: 'Team',
  audit: 'Audit log',
}

function StaffHome({ token }: { token: string }) {
  const api = useMemo(() => staffApi(token), [token])
  const [me, setMe] = useState<Me | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('queue')
  const [opened, setOpened] = useState<number | null>(null)
  const [openedProject, setOpenedProject] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    api
      .session()
      .then((who) => !cancelled && setMe(who))
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api])

  if (problem) {
    return (
      <p className={form.problem} role="alert">
        {problem}
      </p>
    )
  }
  if (!me) return <p className={form.hint}>Loading…</p>
  const admin = me.role === 'administrator'
  return (
    <>
      <p className={form.hint} data-testid="signed-in-as">
        Signed in as {me.email} · {admin ? 'Administrator' : 'Reviewer'}
      </p>
      <div className={styles.tabs} role="tablist" aria-label="Watcher work">
        {(['queue', 'projects', 'evaluation', ...(admin ? ['team', 'audit'] : [])] as Tab[]).map(
          (name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => {
                setTab(name)
                setOpened(null)
                setOpenedProject(null)
              }}
            >
              {TAB_LABELS[name]}
            </button>
          ),
        )}
      </div>
      {tab === 'queue' &&
        (opened === null ? (
          <Queue api={api} onOpen={setOpened} />
        ) : (
          <Moderate api={api} id={opened} onDone={() => setOpened(null)} />
        ))}
      {tab === 'projects' && (
        <ProjectsArea api={api} admin={admin}>
          {openedProject === null ? (
            <ProjectsTab api={api} admin={admin} onOpen={setOpenedProject} />
          ) : (
            <ProjectRun
              api={api}
              admin={admin}
              contractId={openedProject}
              onBack={() => setOpenedProject(null)}
            />
          )}
        </ProjectsArea>
      )}
      {tab === 'evaluation' && <EvaluationTab api={api} />}
      {tab === 'team' && <Team api={api} />}
      {tab === 'audit' && <Audit api={api} />}
    </>
  )
}

function messageOf(error: unknown): string {
  return error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'
}

function Queue({ api, onOpen }: { api: StaffApi; onOpen: (id: number) => void }) {
  const [items, setItems] = useState<QueueItem[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<ReportSort>('oldest') // the order to review them in
  useEffect(() => {
    let cancelled = false
    api
      .queue()
      .then((list) => !cancelled && setItems(list))
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api])
  if (problem) return <p className={form.problem}>{problem}</p>
  if (!items) return <p className={form.hint}>Loading the reports…</p>
  if (items.length === 0) return <p className={form.hint}>No reports are waiting. Well done.</p>
  const shown = searchAndSort(
    items,
    (item) => ({
      at: item.sent_at,
      place: item.place_name,
      project: item.contract_id,
      text: item.excerpt,
      kind: item.kind && KIND_LABELS[item.kind],
    }),
    query,
    sort,
  )
  return (
    <>
      <ReportListControls
        query={query}
        onQuery={setQuery}
        sort={sort}
        onSort={setSort}
        shown={shown.length}
        total={items.length}
      />
      <ul className={styles.queue} aria-label="Reports to review">
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" className={styles.item} onClick={() => onOpen(item.id)}>
              <span className={styles.meta}>
                #{item.id} · {shortDate(item.sent_at.slice(0, 10))} · {STATUS_LABELS[item.status]}
                {item.kind && ` · ${KIND_LABELS[item.kind]}`}
                {item.photos > 0 && ` · ${item.photos} photo${item.photos > 1 ? 's' : ''}`}
              </span>
              <strong>{item.place_name ?? 'Place not named'}</strong>
              {item.contract_id && <span className={styles.meta}>Project {item.contract_id}</span>}
              <span>{item.excerpt}…</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

function Moderate({ api, id, onDone }: { api: StaffApi; id: number; onDone: () => void }) {
  const ids = useId()
  const [report, setReport] = useState<OpenedReport | null>(null)
  const [body, setBody] = useState('')
  const [place, setPlace] = useState('')
  const [photos, setPhotos] = useState<number[]>([])
  const [project, setProject] = useState('')
  const [reason, setReason] = useState<RejectReason | ''>('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    api
      .open(id)
      .then((opened) => {
        if (cancelled) return
        setReport(opened)
        setBody(opened.body)
        setPlace(opened.place_name ?? '')
        setProject(opened.contract_id ?? opened.matched_contract_id ?? '')
      })
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, id])

  const decide = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true)
      setProblem(null)
      try {
        await action()
        onDone()
      } catch (error) {
        setProblem(messageOf(error))
      } finally {
        setBusy(false)
      }
    },
    [onDone],
  )

  if (!report) {
    return problem ? (
      <p className={form.problem}>{problem}</p>
    ) : (
      <p className={form.hint}>Opening…</p>
    )
  }
  return (
    <section className={styles.moderate} aria-label={`Report ${id}`}>
      <button type="button" className={page.secondary} onClick={onDone}>
        Back to the list
      </button>
      <div className={styles.columns}>
        <div className={styles.card}>
          <h2>As sent</h2>
          <p className={form.hint}>
            #{report.id} · {shortDate(report.sent_at.slice(0, 10))}
            {report.kind && ` · ${KIND_LABELS[report.kind]}`}
            {report.contract_id && ` · Project ${report.contract_id}`}
          </p>
          <p className={styles.original}>{report.body}</p>
          <p className={form.hint}>
            {report.place_name ?? 'Place not named'} ({report.latitude.toFixed(5)},{' '}
            {report.longitude.toFixed(5)})
          </p>
          {report.photos.length > 0 && (
            <fieldset className={styles.photos}>
              <legend className={form.label}>
                Photos: publish only those with no faces, house numbers, or plate numbers
              </legend>
              {report.photos.map((p) => (
                <label key={p.position} className={styles.photo}>
                  <img src={p.url} alt={`Photo ${p.position} from the report`} />
                  <span>
                    <input
                      type="checkbox"
                      checked={photos.includes(p.position)}
                      onChange={(event) =>
                        setPhotos((chosen) =>
                          event.target.checked
                            ? [...chosen, p.position]
                            : chosen.filter((n) => n !== p.position),
                        )
                      }
                    />{' '}
                    Publish photo {p.position}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <div className={styles.card}>
          <h2>To publish</h2>
          <p className={form.hint}>
            Remove names of private persons, house and plate numbers, and anything that could
            identify the reporter. Keep what can be checked.
          </p>
          <label className={form.label} htmlFor={`${ids}-body`}>
            Text
          </label>
          <textarea
            id={`${ids}-body`}
            className={form.textarea}
            rows={8}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <fieldset className={styles.projects}>
            <legend className={form.label}>Which project is it about?</legend>
            <p className={form.hint}>
              {report.contract_id
                ? `The reporter named ${report.contract_id}.`
                : report.matched_contract_id
                  ? `Suggested: ${report.matched_contract_id}, clearly the closest and best-worded.`
                  : 'No candidate was clearly ahead: choose one, or none.'}
            </p>
            {report.match_candidates.map((c) => (
              <label key={c.contract_id} className={styles.candidate}>
                <input
                  type="radio"
                  name={`${ids}-project`}
                  checked={project === c.contract_id}
                  onChange={() => setProject(c.contract_id)}
                />
                <span>
                  <strong>{c.contract_id}</strong> · {c.distance_km.toFixed(2)} km · {c.status}
                  <span className={form.hint}>{c.description}</span>
                </span>
              </label>
            ))}
            <label className={styles.candidate}>
              <input
                type="radio"
                name={`${ids}-project`}
                checked={project === ''}
                onChange={() => setProject('')}
              />
              <span>None of these, or not a listed project</span>
            </label>
          </fieldset>
          <label className={form.label} htmlFor={`${ids}-place`}>
            Place
          </label>
          <input
            id={`${ids}-place`}
            className={form.input}
            value={place}
            onChange={(event) => setPlace(event.target.value)}
          />
          <button
            type="button"
            className={page.primary}
            disabled={busy || body.trim().length < 20}
            onClick={() =>
              void decide(() =>
                api.publish(id, {
                  body: body.trim(),
                  place_name: place.trim() || null,
                  photos,
                  contract_id: project || null,
                }),
              )
            }
          >
            Publish
          </button>
          <div className={styles.reject}>
            <label className={form.label} htmlFor={`${ids}-reason`}>
              Or don’t publish, because
            </label>
            <select
              id={`${ids}-reason`}
              className={form.input}
              value={reason}
              onChange={(event) => setReason(event.target.value as RejectReason | '')}
            >
              <option value="">Choose the reason the reporter will see</option>
              {Object.entries(REJECT_REASONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={page.secondary}
              disabled={busy || !reason}
              onClick={() => reason && void decide(() => api.reject(id, reason))}
            >
              Don’t publish
            </button>
          </div>
          {problem && (
            <p className={form.problem} role="alert">
              {problem}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

function Team({ api }: { api: StaffApi }) {
  const ids = useId()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('reviewer')
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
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

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    setProblem(null)
    try {
      const made = await api.invite(email.trim(), role)
      setLink({ email: email.trim(), url: made.invite_link })
      setEmail('')
      setVersion((v) => v + 1)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const change = async (member: Member, next: { role: Role; active: boolean }) => {
    setProblem(null)
    try {
      await api.change(member.user_id, next.role, next.active)
      setVersion((v) => v + 1)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  return (
    <div className={styles.columns}>
      <form className={styles.card} onSubmit={invite}>
        <h2>Invite someone</h2>
        <label className={form.label} htmlFor={`${ids}-email`}>
          Email
        </label>
        <input
          id={`${ids}-email`}
          className={form.input}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <label className={form.label} htmlFor={`${ids}-role`}>
          Role
        </label>
        <select
          id={`${ids}-role`}
          className={form.input}
          value={role}
          onChange={(event) => setRole(event.target.value as Role)}
        >
          <option value="reviewer">Reviewer: reviews reports and red flags</option>
          <option value="administrator">Administrator: also manages the team</option>
        </select>
        <button type="submit" className={page.primary} disabled={!email.trim()}>
          Create invite link
        </button>
        {link && (
          <div className={styles.link} data-testid="invite-link">
            <p>
              Send this link to <strong>{link.email}</strong>. It lets them set a password, and
              stops working after a while.
            </p>
            <input className={form.input} readOnly value={link.url} aria-label="Invite link" />
            <button
              type="button"
              className={page.secondary}
              onClick={() => void navigator.clipboard?.writeText(link.url)}
            >
              Copy the link
            </button>
          </div>
        )}
        {problem && (
          <p className={form.problem} role="alert">
            {problem}
          </p>
        )}
      </form>
      <div className={styles.card}>
        <h2>The team</h2>
        {!members ? (
          <p className={form.hint}>Loading…</p>
        ) : (
          <ul className={styles.members}>
            {members.map((m) => (
              <li key={m.user_id} data-active={m.active}>
                <span>
                  <strong>{m.email}</strong>
                  <span className={form.hint}>
                    {m.role === 'administrator' ? 'Administrator' : 'Reviewer'}
                    {m.active ? '' : ' · no access'}
                  </span>
                </span>
                <span className={styles.actions}>
                  <button
                    type="button"
                    className={page.secondary}
                    onClick={() =>
                      void change(m, {
                        role: m.role === 'administrator' ? 'reviewer' : 'administrator',
                        active: m.active,
                      })
                    }
                  >
                    Make {m.role === 'administrator' ? 'reviewer' : 'administrator'}
                  </button>
                  <button
                    type="button"
                    className={page.secondary}
                    onClick={() => void change(m, { role: m.role, active: !m.active })}
                  >
                    {m.active ? 'Remove access' : 'Give access back'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const ACTIONS: Record<string, string> = {
  sign_in: 'Signed in',
  open_report: 'Opened report',
  publish_report: 'Published report',
  reject_report: 'Didn’t publish report',
  set_staff: 'Changed the team',
}

function Audit({ api }: { api: StaffApi }) {
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const more = useCallback(
    async (before: number) => {
      try {
        const page = await api.audit(before)
        setEntries((shown) => [...shown, ...page])
        setDone(page.length < 50)
      } catch (error) {
        setProblem(messageOf(error))
      }
    },
    [api],
  )
  useEffect(() => {
    let cancelled = false
    api
      .audit()
      .then((page) => {
        if (cancelled) return
        setEntries(page)
        setDone(page.length < 50)
      })
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api])
  return (
    <div className={styles.card}>
      <h2>Audit log</h2>
      {problem && <p className={form.problem}>{problem}</p>}
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.at).toLocaleString('en-PH')}</td>
                <td>{e.actor_email ?? 'Former watcher'}</td>
                <td>
                  {ACTIONS[e.action] ?? e.action}
                  {e.report_id !== null && ` #${e.report_id}`}
                </td>
                <td className={form.hint}>
                  {Object.entries(e.details)
                    .map(([k, v]) => `${k.replaceAll('_', ' ')}: ${String(v)}`)
                    .join(' · ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!done && entries.length > 0 && (
        <button
          type="button"
          className={page.secondary}
          onClick={() => void more(entries.at(-1)!.id)}
        >
          Older
        </button>
      )}
    </div>
  )
}
