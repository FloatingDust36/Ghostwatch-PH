import type { Session } from '@supabase/supabase-js'
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { STATUS_LABELS, STATUS_TONES } from '../api/reports'
import {
  REJECT_REASONS,
  StaffError,
  staffApi,
  type Me,
  type OpenedReport,
  type QueueItem,
  type RejectReason,
  type ReportFilter,
  type StaffApi,
} from '../api/staff'
import { photoUrl } from '../api/feed'
import { onReportChange, type ReportChange } from '../api/live'
import { arrivedFor, arrivedToSetPassword, linkFailed, supabase } from '../api/supabase'
import { Backdrop } from '../components/Backdrop'
import { ButtonIcon } from '../components/ButtonIcon'
import page from '../components/Page.module.css'
import { ReportListControls } from '../components/ReportListControls'
import { AccountMenu } from '../components/AccountMenu'
import { PageBar } from '../components/PageBar'
import { Skeleton } from '../components/Skeleton'
import { shortDate } from '../format/timeline'
import { searchAndSort, type ReportSort } from '../state/reportList'
import { useTheme } from '../theme/useTheme'
import { ProjectsArea, ProjectsTab } from './AdminProjects'
import { ProjectRun, type Section } from './ProjectReview'
import { AuditTab } from './AuditTab'
import { ErrorsTab } from './ErrorsTab'
import { TeamTab } from './TeamTab'
import tone from '../styles/tone.module.css'
import form from './ReportScreen.module.css'
import styles from './StaffScreen.module.css'
import { AuthLayout, ChoosePassword, NoAccess, SignIn } from './WatcherAuth'

/**
 * Watchers only (ADR 0036): sign in, then moderate reports (and, for administrators, manage the team and read
 * the audit log). Spec: docs/specs/A12-B8-reports.md (4, 5, 7, 9). The server checks every request;
 * nothing here grants access by itself.
 */
export function StaffScreen() {
  const { theme, toggle } = useTheme()
  const { session, ready } = useSession()
  const [passwordSet, setPasswordSet] = useState(!arrivedToSetPassword)
  const [changing, setChanging] = useState(false) // "Change password" is open
  const [me, setMe] = useState<Me | null>(null) // the signed-in watcher, once the API says
  const signOut = () => {
    setChanging(false)
    setMe(null)
    void supabase().auth.signOut()
  }
  return (
    <div className={page.page}>
      <Backdrop />
      <PageBar theme={theme} onToggleTheme={toggle}>
        {session && (
          <AccountMenu
            email={session.user.email ?? ''}
            role={me ? (me.role === 'administrator' ? 'Administrator' : 'Reviewer') : null}
            onChangePassword={() => setChanging(true)}
            onSignOut={signOut}
          />
        )}
      </PageBar>
      <main className={form.main}>
        {!ready ? (
          <Skeleton label="Checking your session" shape="panel" />
        ) : !session ? (
          <AuthLayout>
            <SignIn linkFailed={linkFailed} />
          </AuthLayout>
        ) : !passwordSet ? (
          <AuthLayout>
            <ChoosePassword mode={arrivedFor ?? 'invite'} onDone={() => setPasswordSet(true)} />
          </AuthLayout>
        ) : changing ? (
          <AuthLayout>
            <ChoosePassword
              mode="change"
              email={session.user.email}
              onDone={() => setChanging(false)}
              onCancel={() => setChanging(false)}
            />
          </AuthLayout>
        ) : (
          <StaffHome token={session.access_token} onMe={setMe} onSignOut={signOut} />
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

type Tab = 'queue' | 'projects' | 'team' | 'audit' | 'errors'
const TAB_LABELS: Record<Tab, string> = {
  queue: 'Review Reports',
  projects: 'Import Project',
  team: 'Team',
  audit: 'Audit Log',
  errors: 'Errors',
}

function StaffHome({
  token,
  onMe,
  onSignOut,
}: {
  token: string
  onMe: (me: Me) => void
  onSignOut: () => void
}) {
  const api = useMemo(() => staffApi(token), [token])
  const [me, setMe] = useState<Me | null>(null)
  const [problem, setProblem] = useState<unknown>(null)
  // Where you are (the tab, the open report, the open project) lives in the address, so Back and
  // Forward move between them.
  const search = useSearch({ from: '/watchers' })
  const navigate = useNavigate({ from: '/watchers' })
  const router = useRouter()
  /** How many steps of the history the open project's page has taken since the list. */
  const stepsIn = () => router.state.location.state.stepsIn
  const opened = search.report ?? null
  const openedProject = search.project ?? null
  // Whether the open item was added as a step of its own: closing it then goes Back.
  const addedStep = useRef(false)
  // The reports waiting, kept here so the tab can show how many.
  const [queue, setQueue] = useState<QueueItem[] | null>(null)
  const [queueProblem, setQueueProblem] = useState<string | null>(null)
  const [queueVersion, setQueueVersion] = useState(0)
  // Which reports the list shows: waiting (to review), or decided ones looked back at.
  const [filter, setFilter] = useState<ReportFilter>('waiting')
  // The last change the database announced (ADR 0049): the lists fetch again, and an open report
  // says when someone else has decided it.
  const [lastChange, setLastChange] = useState<ReportChange | null>(null)
  useEffect(() => {
    let cancelled = false
    api
      .session()
      .then((who) => {
        if (cancelled) return
        setMe(who)
        onMe(who)
      })
      .catch((error: unknown) => !cancelled && setProblem(error))
    return () => {
      cancelled = true
    }
  }, [api, onMe])
  useEffect(() => {
    if (!me) return
    let cancelled = false
    api
      .queue()
      .then((list) => {
        if (cancelled) return
        setQueue(list)
        setQueueProblem(null)
      })
      .catch((error: unknown) => !cancelled && setQueueProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, me, queueVersion])
  useEffect(() => {
    if (!me) return
    return onReportChange((change) => {
      setQueueVersion((v) => v + 1)
      setLastChange(change)
    })
  }, [me])

  if (problem) {
    // No watcher access (never given, or removed), or the account couldn't be checked.
    const noAccess = problem instanceof StaffError && problem.status === 403
    return (
      <AuthLayout>
        <NoAccess
          title={noAccess ? 'No watcher access' : 'We couldn’t load your account'}
          message={messageOf(problem)}
          onRetry={noAccess ? undefined : () => window.location.reload()}
          onSignOut={onSignOut}
        />
      </AuthLayout>
    )
  }
  if (!me) return <Skeleton label="Loading your account" shape="list" count={2} />
  const admin = me.role === 'administrator'
  // Reviewers review reports; administrators also run projects and manage the team.
  const tabs: Tab[] = [
    'queue',
    ...(admin ? (['projects', 'team', 'audit', 'errors'] as Tab[]) : []),
  ]
  const waiting = queue?.length ?? null
  const tab: Tab = search.tab && tabs.includes(search.tab) ? search.tab : 'queue'
  const goTab = (name: Tab) => {
    addedStep.current = false
    void navigate({ search: { tab: name === 'queue' ? undefined : name } })
  }
  const openReport = (id: number) => {
    addedStep.current = true
    void navigate({ search: (prev) => ({ ...prev, report: id }) })
  }
  const openProject = (id: string) => {
    void navigate({ search: (prev) => ({ ...prev, project: id }), state: { stepsIn: 1 } })
  }
  // A part of the project's page is a step too, so Back returns to the one before it.
  const goSection = (section: Section) => {
    const steps = stepsIn()
    void navigate({
      search: (prev) => ({ ...prev, section: section === 'card' ? undefined : section }),
      state: { stepsIn: steps && steps + 1 },
    })
  }
  const clearOpened = () =>
    void navigate({
      search: (prev) => ({ ...prev, report: undefined, project: undefined, section: undefined }),
      replace: true,
    })
  const closeOpened = () => {
    if (addedStep.current) {
      addedStep.current = false
      window.history.back()
    } else clearOpened()
  }
  // The project page's own Back goes to the list, past the parts looked at.
  const closeProject = () => {
    const steps = stepsIn()
    if (steps) window.history.go(-steps)
    else clearOpened()
  }
  // A project's page has its own tabs, where these sit.
  const inProject = tab === 'projects' && openedProject !== null
  return (
    <div className={styles.home}>
      <h1 className={styles.srOnly}>{inProject ? `Project ${openedProject}` : TAB_LABELS[tab]}</h1>
      {!inProject && (
        <div className={styles.bar}>
          <div className={styles.tabs} role="tablist" aria-label="Watcher work">
            {tabs.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={tab === name}
                onClick={() => goTab(name)}
              >
                {TAB_LABELS[name]}
                {name === 'queue' && waiting !== null && waiting > 0 && (
                  <span className={styles.count} aria-label={`${waiting} waiting`}>
                    {waiting}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* Keyed by what is shown, so each tab and each opened report fades in. */}
      <div key={`${tab}-${opened ?? ''}-${openedProject ?? ''}`} className={styles.panel}>
        {tab === 'queue' &&
          (opened === null ? (
            <Queue
              key={filter}
              api={api}
              filter={filter}
              onFilter={setFilter}
              version={queueVersion}
              waiting={queue}
              problem={queueProblem}
              onOpen={openReport}
            />
          ) : (
            <Moderate
              api={api}
              id={opened}
              change={lastChange}
              onDone={() => {
                closeOpened()
                setQueueVersion((v) => v + 1)
              }}
            />
          ))}
        {tab === 'projects' && (
          <ProjectsArea api={api} admin={admin}>
            {openedProject === null ? (
              <ProjectsTab api={api} admin={admin} onOpen={openProject} />
            ) : (
              <ProjectRun
                api={api}
                admin={admin}
                contractId={openedProject}
                section={search.section ?? 'card'}
                onSection={goSection}
                onBack={closeProject}
              />
            )}
          </ProjectsArea>
        )}
        {tab === 'team' && <TeamTab api={api} meEmail={me.email} />}
        {tab === 'audit' && <AuditTab api={api} meEmail={me.email} />}
        {tab === 'errors' && <ErrorsTab api={api} />}
      </div>
    </div>
  )
}

function messageOf(error: unknown): string {
  return error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'
}

const FILTER_LABELS: Record<ReportFilter, string> = {
  waiting: 'Waiting',
  published: 'Published',
  not_published: 'Not published',
  closed: 'Closed',
  all: 'All',
}
const FILTERS: ReportFilter[] = ['waiting', 'published', 'not_published', 'all']
const FILTER_TONES: Record<ReportFilter, string> = {
  waiting: 'wait',
  published: 'go',
  not_published: 'stop',
  closed: 'quiet',
  all: 'info',
}

/** Statuses still waiting for a reviewer's decision. */
const isWaiting = (status: string) => status === 'received' || status === 'under_review'

/** Reports to review (the waiting ones, oldest first), or decided ones to look back at. */
function Queue({
  api,
  filter,
  onFilter,
  version,
  waiting,
  problem,
  onOpen,
}: {
  api: StaffApi
  filter: ReportFilter
  onFilter: (filter: ReportFilter) => void
  /** Goes up when a report changes: decided ones are fetched again. */
  version: number
  waiting: QueueItem[] | null
  problem: string | null
  onOpen: (id: number) => void
}) {
  const [past, setPast] = useState<QueueItem[] | null>(null)
  const [pastProblem, setPastProblem] = useState<string | null>(null)
  useEffect(() => {
    if (filter === 'waiting') return
    let cancelled = false
    api
      .reports(filter)
      .then((list) => !cancelled && setPast(list))
      .catch((error: unknown) => !cancelled && setPastProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, filter, version])
  const items = filter === 'waiting' ? waiting : past
  const listProblem = filter === 'waiting' ? problem : pastProblem
  const [query, setQuery] = useState('')
  // Waiting ones in the order to review them; decided ones newest first.
  const [sort, setSort] = useState<ReportSort>(filter === 'waiting' ? 'oldest' : 'newest')

  const filters = (
    <div className={styles.filters} role="group" aria-label="Show">
      {FILTERS.map((f) => (
        <button
          key={f}
          type="button"
          data-tone={FILTER_TONES[f]}
          aria-pressed={filter === f}
          onClick={() => onFilter(f)}
        >
          {FILTER_LABELS[f]}
        </button>
      ))}
    </div>
  )
  let content
  if (listProblem && !items) content = <p className={form.problem}>{listProblem}</p>
  else if (!items) content = <Skeleton label="Loading the reports" shape="list" />
  else if (items.length === 0) {
    content = (
      <div className={styles.empty}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M5 12.5l4.2 4.2L19 7" />
        </svg>
        {filter === 'waiting' ? (
          <>
            <h2>All caught up</h2>
            <p>
              No reports are waiting for a reviewer. New ones appear here as citizens send them.
            </p>
          </>
        ) : (
          <>
            <h2>None yet</h2>
            <p>No reports are {FILTER_LABELS[filter].toLowerCase()} yet.</p>
          </>
        )}
      </div>
    )
  } else {
    const shown = searchAndSort(
      items,
      (item) => ({
        at: item.sent_at,
        place: item.place_name,
        project: item.contract_id,
        text: item.excerpt,
      }),
      query,
      sort,
    )
    content = (
      <>
        <ReportListControls
          query={query}
          onQuery={setQuery}
          sort={sort}
          onSort={setSort}
          shown={shown.length}
          total={items.length}
        />
        <ul
          className={styles.queue}
          aria-label={filter === 'waiting' ? 'Reports to review' : 'Reports'}
        >
          {shown.map((item) => (
            <li key={item.id}>
              <button type="button" className={styles.item} onClick={() => onOpen(item.id)}>
                <span className={styles.itemMain}>
                  <span className={styles.itemTop}>
                    <span className={styles.number}>#{item.id}</span>
                    <span className={tone.badge} data-tone={STATUS_TONES[item.status]}>
                      {STATUS_LABELS[item.status]}
                    </span>
                    <time dateTime={item.sent_at}>{shortDate(item.sent_at.slice(0, 10))}</time>
                  </span>
                  <strong className={styles.place}>{item.place_name ?? 'Place not named'}</strong>
                  <span className={styles.excerpt}>{item.excerpt}…</span>
                </span>
                <span className={styles.itemSide}>
                  {item.contract_id ? (
                    <span className={styles.project}>{item.contract_id}</span>
                  ) : (
                    <span className={styles.noProject}>No project named</span>
                  )}
                  <span className={styles.photoCount}>
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                      <circle cx="12" cy="13" r="3.5" />
                    </svg>
                    {item.photos === 0
                      ? 'No photos'
                      : `${item.photos} photo${item.photos > 1 ? 's' : ''}`}
                  </span>
                  <span className={styles.go}>
                    {isWaiting(item.status) ? 'Review' : 'Open'}
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </>
    )
  }
  return (
    <div className={styles.queueArea}>
      {filters}
      {content}
    </div>
  )
}

function Moderate({
  api,
  id,
  change,
  onDone,
}: {
  api: StaffApi
  id: number
  /** The last change announced: if it is this report, decided by someone else, it says so. */
  change: ReportChange | null
  onDone: () => void
}) {
  const ids = useId()
  const [report, setReport] = useState<OpenedReport | null>(null)
  const [body, setBody] = useState('')
  const [place, setPlace] = useState('')
  const [photos, setPhotos] = useState<number[]>([])
  const [project, setProject] = useState('')
  const [reason, setReason] = useState<RejectReason | ''>('')
  const [ownReason, setOwnReason] = useState('')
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

  const back = (
    <button type="button" className={styles.back} onClick={onDone}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M15 6l-6 6 6 6" />
      </svg>
      All Reports
    </button>
  )
  if (!report) {
    return (
      <section className={styles.moderate} aria-label={`Report ${id}`}>
        {back}
        {problem ? (
          <p className={form.problem}>{problem}</p>
        ) : (
          <Skeleton label="Opening the report" shape="columns" />
        )}
      </section>
    )
  }
  const decided = !isWaiting(report.status)
  // Another reviewer decided (or removed) it while it was open here.
  const elsewhere =
    !decided && !busy && change?.id === report.id && !isWaiting(change.status)
      ? change.status
      : null
  return (
    <section className={styles.moderate} aria-label={`Report ${id}`}>
      <div className={styles.moderateHead}>
        {back}
        <p className={styles.itemTop}>
          <span className={styles.number}>Report #{report.id}</span>
          <span className={tone.badge} data-tone={STATUS_TONES[report.status]}>
            {STATUS_LABELS[report.status]}
          </span>
          <time dateTime={report.sent_at}>Sent {shortDate(report.sent_at.slice(0, 10))}</time>
          {report.contract_id && <span className={styles.project}>{report.contract_id}</span>}
        </p>
      </div>
      {elsewhere && (
        <p className={styles.elsewhere} role="alert">
          {elsewhere === 'deleted'
            ? 'This report was just removed.'
            : `Another reviewer just decided this report: ${STATUS_LABELS[elsewhere as keyof typeof STATUS_LABELS] ?? elsewhere}.`}{' '}
          <button type="button" className={page.secondary} onClick={onDone}>
            Back to the List
          </button>
        </p>
      )}
      <div className={styles.columns}>
        <div className={styles.card} data-tone="wait">
          <h2 className={styles.marked}>
            <span className={tone.mark} aria-hidden>
              <ButtonIcon name="lock" />
            </span>
            As Sent
          </h2>
          <p className={form.hint}>Private: only watchers see the original.</p>
          <p className={styles.original}>{report.body}</p>
          <p className={form.hint}>
            {report.place_name ?? 'Place not named'} ({report.latitude.toFixed(5)},{' '}
            {report.longitude.toFixed(5)})
          </p>
          {report.photos.length > 0 && decided && (
            <div className={styles.photos}>
              {report.photos.map((p) => (
                <img key={p.position} src={p.url} alt={`Photo ${p.position} from the report`} />
              ))}
            </div>
          )}
          {report.photos.length > 0 && !decided && (
            <fieldset className={styles.photos}>
              <legend className={form.label}>Photos</legend>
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
        {decided ? (
          <Decision report={report} />
        ) : (
          <div className={styles.card} data-tone="go">
            <h2 className={styles.marked}>
              <span className={tone.mark} aria-hidden>
                <ButtonIcon name="send" />
              </span>
              To Publish
            </h2>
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
                  ? `The reporter named ${report.contract_id}.${
                      report.match_candidates.length > 1
                        ? ' Projects near the pin are listed too, nearest first.'
                        : ''
                    }`
                  : report.match_candidates.length > 0
                    ? 'Projects near the pin, nearest first. Pick the one this report is about, or None of these.'
                    : 'No project has a site near the pin.'}
              </p>
              {[...report.match_candidates]
                .sort((a, b) => a.distance_km - b.distance_km)
                .map((c) => (
                  <label key={c.contract_id} className={styles.candidate}>
                    <input
                      type="radio"
                      name={`${ids}-project`}
                      checked={project === c.contract_id}
                      onChange={() => setProject(c.contract_id)}
                    />
                    <span>
                      <span>
                        <strong>{c.contract_id}</strong>
                        {c.contract_id === report.matched_contract_id && (
                          <span className={styles.suggested}>Suggested</span>
                        )}{' '}
                        · {c.distance_km.toFixed(2)} km away · {c.status}
                      </span>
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
              className={`${tone.solid} ${tone.big}`}
              data-tone="go"
              disabled={busy || elsewhere !== null || body.trim().length < 20}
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
              <ButtonIcon name="yes" />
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
              {reason === 'own' && (
                <>
                  <label className={form.label} htmlFor={`${ids}-own`}>
                    The reason, in your words
                  </label>
                  <textarea
                    id={`${ids}-own`}
                    className={form.textarea}
                    rows={3}
                    maxLength={300}
                    placeholder="What the reporter will read on the track page"
                    value={ownReason}
                    onChange={(event) => setOwnReason(event.target.value)}
                  />
                </>
              )}
              <button
                type="button"
                className={`${tone.button} ${tone.big}`}
                data-tone="stop"
                disabled={
                  busy ||
                  elsewhere !== null ||
                  !reason ||
                  (reason === 'own' && ownReason.trim().length < 10)
                }
                onClick={() =>
                  reason &&
                  void decide(() =>
                    api.reject(id, reason, reason === 'own' ? ownReason.trim() : undefined),
                  )
                }
              >
                <ButtonIcon name="no" />
                Don’t Publish
              </button>
            </div>
            {problem && (
              <p className={form.problem} role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

/** A decided report: what was published, or why not, and its history. Read only. */
function Decision({ report }: { report: OpenedReport }) {
  const published = report.published
  const reason = report.history.findLast((step) => step.reason)?.reason
  return (
    <div className={styles.card}>
      <h2>{STATUS_LABELS[report.status]}</h2>
      {published ? (
        <>
          <p className={styles.original}>{published.body}</p>
          <p className={form.hint}>
            {[published.place_name, published.contract_id && `Project ${published.contract_id}`]
              .filter(Boolean)
              .join(' · ') || 'No place or project'}
          </p>
          {published.photo_paths.length > 0 && (
            <div className={styles.photos}>
              {published.photo_paths.map((path, k) => (
                <img key={path} src={photoUrl(path)} alt={`Published photo ${k + 1}`} />
              ))}
            </div>
          )}
        </>
      ) : (
        reason && (
          <p>
            <strong>The reporter was told:</strong> {reason}
          </p>
        )
      )}
      <ol className={styles.history} aria-label="History">
        {report.history.map((step, k) => (
          <li key={k}>
            <span>{STATUS_LABELS[step.status]}</span>
            <time dateTime={step.at}>{shortDate(step.at.slice(0, 10))}</time>
          </li>
        ))}
      </ol>
    </div>
  )
}
