import { useEffect, useId, useState, type ReactNode } from 'react'
import { Skeleton } from '../components/Skeleton'
import type { DocumentFinding } from '../api/documents'
import {
  StaffError,
  type Comparison,
  type DocType,
  type FetchState,
  type DraftDocument,
  type FactVerdict,
  type ReviewStatus,
  type RunStep,
  type StaffApi,
  type WorkingItem,
  type WorkingProject,
  type WorkingSet,
  type WorkingState,
} from '../api/staff'
import { explainDocumentFlag } from '../format/documentFlags'
import { contractorName, pesoShort, statusText } from '../format/record'
import { documentName, RED_FLAG_LABELS } from '../format/redFlags'
import { shortDate } from '../format/timeline'
import { FACT_LABELS } from '../format/facts'
import { useRunner } from '../state/runner'
import { CardDetails } from './CardDetails'
import page from '../components/Page.module.css'
import form from './ReportScreen.module.css'
import styles from './AdminProjects.module.css'
import staff from './StaffScreen.module.css'
import { pauseFetch, startFetch, stopFetch, useFetchProgress } from '../state/dpwhFetch'

/**
 * The admin screen's projects (A17, docs/specs/A17-import-run-publish.md): import records saved
 * from DPWH's API, tick projects and run them, watch each check, review the draft, publish it.
 * An administrator's open page runs the queued projects (ADR 0031); the server checks every request.
 */

const COMPARISON_LABELS: Record<Comparison, string> = {
  new: 'New',
  changed: 'Changed',
  unchanged: 'Unchanged',
  current: 'On the map',
}

const STATE_LABELS: Record<WorkingState, string> = {
  ready: 'Ready to run',
  queued: 'Waiting to run',
  running: 'Running',
  draft: 'Draft: review it',
  failed: 'Failed',
  published: 'Published',
}

const BANDS = ['Nothing unusual', 'Worth a closer look']
const SATELLITE_WORDS = {
  visible: 'a change is visible',
  not_visible: 'no change visible',
  unclear: 'can’t tell',
} as const

const REVIEW_LABELS: Record<ReviewStatus, string> = {
  new: 'Not reviewed yet',
  reviewed: 'Reviewed',
  dismissed: 'Dismissed',
  escalated: 'Escalated',
}
/** An administrator's page that looked for runs this recently is running projects. */
const RUNNER_FRESH_MS = 30_000

function messageOf(error: unknown): string {
  return error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'
}

const runnerSeen = (seenAt: string | null) =>
  seenAt !== null && Date.now() - new Date(seenAt).getTime() < RUNNER_FRESH_MS

/**
 * The Projects tab, for the list or one project. An administrator's page runs the queued
 * projects while it is open (ADR 0031): the banner says what it is doing.
 */
export function ProjectsArea({
  api,
  admin,
  children,
}: {
  api: StaffApi
  admin: boolean
  children: ReactNode
}) {
  const runner = useRunner(api, admin)
  return (
    <div className={styles.area}>
      {admin && (runner.doing || runner.problem) && (
        <p className={styles.worker} data-running="true" role="status">
          {runner.doing && (
            <>
              Running <strong>{runner.contractId}</strong>: {runner.doing}…
            </>
          )}
          {runner.problem && <span className={styles.runnerProblem}>{runner.problem}</span>}
        </p>
      )}
      {children}
    </div>
  )
}

/** For watchers who can't run projects: whether an administrator's page is running them. */
function RunnerSeen({ running }: { running: boolean }) {
  return (
    <p className={styles.worker} data-running={running} role="status">
      {running
        ? 'An administrator’s page is running the queued projects.'
        : 'Queued projects wait until an administrator opens this tab.'}
    </p>
  )
}

/** The working set: fetch or import, tick, run. */
export function ProjectsTab({
  api,
  admin,
  onOpen,
}: {
  api: StaffApi
  admin: boolean
  onOpen: (contractId: string) => void
}) {
  const [set, setSet] = useState<{ value: WorkingSet; runner: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)

  // The table refreshes every few seconds, so runs move along on their own.
  useEffect(() => {
    let live = true
    const load = () =>
      api
        .projects()
        .then((value) => live && setSet({ value, runner: runnerSeen(value.worker_seen_at) }))
        .catch((error: unknown) => live && setProblem(messageOf(error)))
    void load()
    const timer = window.setInterval(() => void load(), 4000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [api, version])

  const refresh = () => setVersion((v) => v + 1)
  const run = async (ids: string[]) => {
    setProblem(null)
    try {
      const { queued } = await api.run(ids)
      setNotice(
        queued === 0
          ? 'Those projects are already queued or running.'
          : `${queued} project${queued === 1 ? '' : 's'} queued.`,
      )
      setTicked(new Set())
      refresh()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  if (!set && problem) return <p className={form.problem}>{problem}</p>
  if (!set) return <Skeleton label="Loading the projects" shape="table" count={6} />
  const projects = set.value.projects
  const all = projects.length > 0 && projects.every((p) => ticked.has(p.contract_id))
  const toggle = (id: string) =>
    setTicked((old) => {
      const next = new Set(old)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className={styles.workspace} data-solo={!admin}>
      <div className={styles.projects}>
        {!admin && <RunnerSeen running={set.runner} />}
        {problem && (
          <p className={form.problem} role="alert">
            {problem}
          </p>
        )}
        {notice && (
          <p className={form.hint} role="status">
            {notice}
          </p>
        )}
        {projects.length === 0 ? (
          <p className={styles.empty}>
            Nothing yet. New and changed projects appear here as the fetch finds them.
          </p>
        ) : (
          <>
            {admin && (
              <div className={staff.actions}>
                <button
                  type="button"
                  className={page.primary}
                  disabled={ticked.size === 0}
                  onClick={() => void run([...ticked])}
                >
                  Run the ticked projects{ticked.size > 0 ? ` (${ticked.size})` : ''}
                </button>
              </div>
            )}
            <div className={staff.scroll}>
              <table className={staff.table} aria-label="Projects in the working set">
                <thead>
                  <tr>
                    {admin && (
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Tick every project"
                          checked={all}
                          onChange={() =>
                            setTicked(all ? new Set() : new Set(projects.map((p) => p.contract_id)))
                          }
                        />
                      </th>
                    )}
                    <th>Contract ID</th>
                    <th>Description</th>
                    <th>What changed</th>
                    <th>State</th>
                    <th>Red flags</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => (
                    <ProjectRow
                      key={p.contract_id}
                      project={p}
                      admin={admin}
                      ticked={ticked.has(p.contract_id)}
                      onTick={() => toggle(p.contract_id)}
                      onOpen={() => onOpen(p.contract_id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {admin && (
        <aside className={styles.side}>
          <FetchFromDpwh api={api} />
        </aside>
      )}
    </div>
  )
}

function ProjectRow({
  project: p,
  admin,
  ticked,
  onTick,
  onOpen,
}: {
  project: WorkingItem
  admin: boolean
  ticked: boolean
  onTick: () => void
  onOpen: () => void
}) {
  const ran = ['draft', 'published'].includes(p.state)
  return (
    <tr>
      {admin && (
        <td>
          <input
            type="checkbox"
            aria-label={`Tick ${p.contract_id}`}
            checked={ticked}
            onChange={onTick}
          />
        </td>
      )}
      <td>
        <button type="button" className={styles.open} onClick={onOpen}>
          {p.contract_id}
        </button>
      </td>
      <td className={styles.description}>{p.description ?? 'Shown after its first run'}</td>
      <td>{p.changes?.length ? p.changes.join(', ') : COMPARISON_LABELS[p.comparison]}</td>
      <td>
        <span className={styles.state} data-state={p.state}>
          {STATE_LABELS[p.state]}
        </span>
      </td>
      <td>{ran ? p.red_flags : '—'}</td>
      <td>{shortDate(p.updated_at.slice(0, 10))}</td>
    </tr>
  )
}

const number = new Intl.NumberFormat('en-PH')

/** "How long ago" for the fetch's last news. */
function ago(at: string | null): string {
  if (!at) return 'not yet'
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000))
  if (seconds < 60) return `${seconds} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  return shortDate(at.slice(0, 10))
}

/**
 * Fetching from DPWH, one button (ADR 0054): the page reads the list through GhostWatch's own
 * Worker, checks each project's record (one request every 2 seconds, stopping at any check DPWH
 * shows), and the new and changed ones appear in the list below, with what changed, as they are
 * found. The progress shown is the running fetch's own, or the latest one's (checked every 5
 * seconds) after a reload.
 */
function FetchFromDpwh({ api }: { api: StaffApi }) {
  const mine = useFetchProgress()
  const [saved, setSaved] = useState<FetchState | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      api
        .latestFetch()
        .then((s) => live && setSaved(s))
        .catch(() => {})
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [api])

  const started = mine.running || mine.stopped !== null || mine.finished
  const at = started ? mine.page : (saved?.last_page ?? 0)
  const pages = started ? mine.pages : (saved?.total_pages ?? 0)
  const read = started ? mine.read : (saved?.read ?? 0)
  const checked = started ? mine.checked : (saved?.checked ?? 0)
  const fresh = started ? mine.fresh : (saved?.new ?? 0)
  const changed = started ? mine.changed : (saved?.changed ?? 0)
  const share = pages ? Math.min(1, at / pages) : 0
  const has = started || saved !== null
  // After a stop (or a reload mid-way) a new fetch carries on; after a finished one it starts again.
  const carryOn = mine.finished
    ? false
    : mine.stopped !== null || (saved !== null && !(saved.stopped ?? '').startsWith('Done'))

  const news =
    mine.running || mine.finished
      ? mine.doing
      : mine.stopped
        ? `Stopped: ${mine.stopped}`
        : saved?.stopped
          ? `Stopped: ${saved.stopped}`
          : saved?.last_at
            ? `Last news ${ago(saved.last_at)}.`
            : ''
  const stats: [string, string][] = [
    ['Page', pages ? `${number.format(at)} of ${number.format(pages)}` : number.format(at)],
    ['Read', number.format(read)],
    ['Checked', number.format(checked)],
    ['New', number.format(fresh)],
    ['Changed', number.format(changed)],
  ]

  return (
    <section className={styles.fetchCard} aria-label="Fetch from DPWH">
      <h2>Fetch from DPWH</h2>
      <div className={styles.fetchActions}>
        {!mine.running ? (
          <button type="button" className={page.primary} onClick={() => void startFetch(api)}>
            {carryOn ? 'Carry on' : 'Fetch from DPWH'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={page.secondary}
              onClick={() => pauseFetch(!mine.paused)}
            >
              {mine.paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className={page.secondary} onClick={stopFetch}>
              Stop
            </button>
          </>
        )}
      </div>
      {has && (
        <div className={styles.fetchState} role="status" aria-label="The latest fetch">
          <div className={styles.fetchBar} aria-hidden="true">
            <span style={{ width: `${share * 100}%` }} />
          </div>
          <dl className={styles.fetchStats}>
            {stats.map(([label, value]) => (
              <div key={label} data-wide={label === 'Page'}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {news && <p className={styles.fetchNews}>{news}</p>}
        </div>
      )}
    </section>
  )
}

const STEP_MARKS: Record<RunStep['status'], string> = {
  done: '✓',
  warning: '!',
  failed: '✕',
  skipped: '–',
}

/** One project: its live trail, its draft card, the reviews, and Publish. */
export function ProjectRun({
  api,
  admin,
  contractId,
  onBack,
}: {
  api: StaffApi
  admin: boolean
  contractId: string
  onBack: () => void
}) {
  const [loaded, setLoaded] = useState<{ value: WorkingProject; runner: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const refresh = () => setVersion((v) => v + 1)

  const active = loaded?.value.run?.state === 'queued' || loaded?.value.run?.state === 'running'
  // While the run goes on, the trail is read every 1.5 seconds (spec 5).
  useEffect(() => {
    let live = true
    const load = () =>
      api
        .project(contractId)
        .then((value) => live && setLoaded({ value, runner: runnerSeen(value.worker_seen_at) }))
        .catch((error: unknown) => live && setProblem(messageOf(error)))
    void load()
    const timer = active ? window.setInterval(() => void load(), 1500) : undefined
    return () => {
      live = false
      if (timer) window.clearInterval(timer)
    }
  }, [api, contractId, version, active])

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
      refresh()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  if (!loaded && problem) return <p className={form.problem}>{problem}</p>
  if (!loaded) return <Skeleton label="Loading the project" shape="columns" />
  const p = loaded.value
  const run = p.run
  const draft = p.draft
  const canPublish = admin && p.state === 'draft' && draft !== null

  return (
    <div className={styles.run}>
      <button type="button" className={page.secondary} onClick={onBack}>
        ← All projects
      </button>
      <header className={styles.head}>
        <p className={staff.meta}>
          {p.contract_id} · {COMPARISON_LABELS[p.comparison]} ·{' '}
          <span className={styles.state} data-state={p.state}>
            {STATE_LABELS[p.state]}
          </span>
          {p.published_at && ` · published ${shortDate(p.published_at.slice(0, 10))}`}
        </p>
        <h2>{p.description ?? 'Description shown after its first run'}</h2>
        {admin && (
          <div className={staff.actions}>
            <button
              type="button"
              className={page.secondary}
              disabled={busy || active}
              onClick={() => void act(() => api.run([p.contract_id]))}
            >
              {run ? 'Run again' : 'Run'}
            </button>
            <button
              type="button"
              className={page.primary}
              disabled={busy || !canPublish}
              onClick={() => void act(() => api.publishProject(p.contract_id))}
            >
              Publish to the map
            </button>
          </div>
        )}
        {p.state === 'published' && (
          <p className={form.hint}>
            This draft is on the public map. <a href={`/map?project=${p.contract_id}`}>Open it</a>
          </p>
        )}
      </header>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      {active && !admin && <RunnerSeen running={loaded.runner} />}

      <section className={staff.card} aria-label="Run trail">
        <h2>
          {run ? `Run ${run.id}` : 'Not run yet'}
          {run?.state === 'running' && ' · running'}
          {run?.state === 'queued' && ' · waiting to run'}
        </h2>
        {run && (
          <ol className={styles.trail}>
            {run.steps.map((step) => (
              <li key={step.position} data-status={step.status}>
                <span className={styles.mark} aria-hidden>
                  {STEP_MARKS[step.status]}
                </span>
                <span>
                  <strong>{step.name}</strong>
                  <span>{step.summary}</span>
                </span>
              </li>
            ))}
            {active && (
              <li data-status="working">
                <span className={styles.mark} aria-hidden>
                  …
                </span>
                <span>
                  <strong>{run.state === 'queued' ? 'Queued' : 'Working'}</strong>
                </span>
              </li>
            )}
          </ol>
        )}
        {run?.error && <p className={form.problem}>{run.error}</p>}
      </section>

      {draft && (
        <Draft
          api={api}
          admin={admin}
          project={p}
          onChanged={refresh}
          documents={draft.documents}
        />
      )}
    </div>
  )
}

const asFinding = (d: DraftDocument): DocumentFinding | null =>
  d.status === 'not_fetched'
    ? null
    : {
        doc_type: d.doc_type,
        url: d.url,
        status: d.status,
        reader: d.reader ?? null,
        red_flags: d.red_flags ?? [],
        checked_at: d.checked_at ?? '',
      }

function Draft({
  api,
  admin,
  project,
  documents,
  onChanged,
}: {
  api: StaffApi
  admin: boolean
  project: WorkingProject
  documents: DraftDocument[]
  onChanged: () => void
}) {
  const record = project.draft!.entry.record
  const findings = documents.map(asFinding).filter((d): d is DocumentFinding => d !== null)
  const blocked = documents.filter((d) => d.status === 'not_fetched')
  const flags: { key: string; title: string; detail: string }[] = [
    ...record.red_flags.map((f) => ({
      key: `${f.code}:${f.component ?? ''}:${f.field ?? ''}`,
      title: RED_FLAG_LABELS[f.code] ?? f.code,
      detail: [
        f.component !== null && `Component ${f.component}`,
        f.field,
        f.value !== null && `says “${f.value}”`,
        f.found !== null && `found ${f.found}`,
      ]
        .filter(Boolean)
        .join(' · '),
    })),
    ...findings.flatMap((d) =>
      d.red_flags.map((f, k) => {
        const text = explainDocumentFlag(f, d.doc_type)
        return { key: `${d.doc_type}:${f.code}:${k}`, title: text.title, detail: text.detail }
      }),
    ),
    // The satellite check: public only once marked Reviewed (ADR 0051).
    ...(record.satellite
      ? [
          {
            key: record.satellite.key,
            title: `Satellite check: ${SATELLITE_WORDS[record.satellite.change]}`,
            detail: `${record.satellite.what} · pictures from ${record.satellite.before.date} and ${record.satellite.after.date}`,
          },
        ]
      : []),
    // The AI's review of the whole record: public only once marked Reviewed (ADR 0051).
    ...(record.ai_review ?? []).map((f) => ({
      key: f.key,
      title: `AI review: ${f.title}`,
      detail: `${f.why} · ${f.fields.map((x) => `${x.path} = ${x.value}`).join(' · ')}`,
    })),
  ]
  return (
    <div className={staff.columns}>
      <section className={staff.card} aria-label="Draft card">
        <h2>The card as the map will show it</h2>
        <p className={staff.meta}>{BANDS[record.band]}</p>
        <dl className={styles.facts}>
          <div>
            <dt>Contractor</dt>
            <dd>{contractorName(record.contractor_raw)}</dd>
          </div>
          <div>
            <dt>Contract amount</dt>
            <dd>{pesoShort(record.award_amount)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{statusText(record.status, record.progress)}</dd>
          </div>
        </dl>
        <CardDetails project={record} draftFindings={findings} />
      </section>
      <div className={styles.side}>
        <section className={staff.card} aria-label="Review the red flags">
          <h2>Review the red flags</h2>
          {flags.length === 0 ? (
            <p className={form.hint}>No red flags to review.</p>
          ) : (
            <ul className={styles.reviews}>
              {flags.map((flag) => (
                <FlagReview
                  key={flag.key}
                  api={api}
                  contractId={project.contract_id}
                  flag={flag}
                  review={project.reviews[flag.key]}
                  onSaved={onChanged}
                />
              ))}
            </ul>
          )}
        </section>
        {documents.some((d) => d.status === 'read' && Object.keys(d.facts ?? {}).length) && (
          <section className={staff.card} aria-label="Check the facts">
            <h2>Check the facts the AI read</h2>
            <p className={form.hint}>
              Each with the passage it was read from. Mark it right when the document says it.
            </p>
            {documents
              .filter((d) => d.status === 'read' && Object.keys(d.facts ?? {}).length)
              .map((d) => (
                <FactChecks
                  key={d.doc_type}
                  api={api}
                  contractId={project.contract_id}
                  document={d}
                  checks={project.fact_checks ?? {}}
                  onChecked={onChanged}
                />
              ))}
          </section>
        )}
        {blocked.length > 0 && (
          <section className={staff.card} aria-label="Documents not fetched">
            <h2>Documents to upload</h2>
            <p className={form.hint}>
              These links are on a site that blocks automated requests, so GhostWatch never fetches
              them. Open each in your browser, save the PDF, and upload it; then run again.
            </p>
            <ul className={styles.reviews}>
              {blocked.map((d) => (
                <UploadDocument
                  key={d.doc_type}
                  api={api}
                  admin={admin}
                  contractId={project.contract_id}
                  document={d}
                  uploaded={project.uploaded_documents.includes(d.doc_type)}
                  onDone={onChanged}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

function FactChecks({
  api,
  contractId,
  document: d,
  checks,
  onChecked,
}: {
  api: StaffApi
  contractId: string
  document: DraftDocument
  checks: Record<string, FactVerdict>
  onChecked: () => void
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const name = documentName(d.doc_type)
  const mark = async (fact: string, verdict: FactVerdict) => {
    setProblem(null)
    try {
      await api.checkFact(contractId, d.doc_type, fact, verdict)
      onChecked()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  return (
    <div className={styles.factGroup}>
      <h3>
        <a href={d.url} target="_blank" rel="noopener noreferrer">
          {name[0].toUpperCase() + name.slice(1)}
        </a>
      </h3>
      <ul className={styles.facts2} aria-label={`Facts from the ${name}`}>
        {Object.entries(d.facts ?? {}).map(([fact, read]) => {
          const verdict = checks[`${d.doc_type}:${fact}`]
          const label = FACT_LABELS[fact] ?? fact
          return (
            <li key={fact} data-verdict={verdict ?? 'unchecked'}>
              <span>
                <strong>{label}</strong>: {String(read.value)}
              </span>
              <q>{read.quote}</q>
              <span className={staff.actions}>
                <button
                  type="button"
                  className={page.secondary}
                  aria-pressed={verdict === 'right'}
                  aria-label={`${label} is right`}
                  onClick={() => void mark(fact, 'right')}
                >
                  Right
                </button>
                <button
                  type="button"
                  className={page.secondary}
                  aria-pressed={verdict === 'wrong'}
                  aria-label={`${label} is wrong`}
                  onClick={() => void mark(fact, 'wrong')}
                >
                  Wrong
                </button>
              </span>
            </li>
          )
        })}
      </ul>
      {problem && <span className={form.problem}>{problem}</span>}
    </div>
  )
}

function FlagReview({
  api,
  contractId,
  flag,
  review,
  onSaved,
}: {
  api: StaffApi
  contractId: string
  flag: { key: string; title: string; detail: string }
  review: WorkingProject['reviews'][string] | undefined
  onSaved: () => void
}) {
  const id = useId()
  const [status, setStatus] = useState<ReviewStatus>(review?.status ?? 'new')
  const [note, setNote] = useState(review?.note ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const save = async () => {
    setProblem(null)
    try {
      await api.review(contractId, flag.key, status, note)
      onSaved()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  return (
    <li data-status={review?.status ?? 'new'}>
      <strong>{flag.title}</strong>
      {flag.detail && <span className={staff.meta}>{flag.detail}</span>}
      <div className={styles.review}>
        <label className={form.label} htmlFor={`${id}-status`}>
          Status
        </label>
        <select
          id={`${id}-status`}
          className={form.input}
          value={status}
          onChange={(event) => setStatus(event.target.value as ReviewStatus)}
        >
          {(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((s) => (
            <option key={s} value={s}>
              {REVIEW_LABELS[s]}
            </option>
          ))}
        </select>
        <label className={form.label} htmlFor={`${id}-note`}>
          Note
        </label>
        <input
          id={`${id}-note`}
          className={form.input}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
        />
        <button type="button" className={page.secondary} onClick={() => void save()}>
          Save
        </button>
      </div>
      {review && review.status !== 'new' && (
        <span className={staff.meta}>
          {REVIEW_LABELS[review.status]} by {review.reviewed_by ?? 'a former watcher'} on{' '}
          {shortDate(review.reviewed_at.slice(0, 10))}
        </span>
      )}
      {problem && <span className={form.problem}>{problem}</span>}
    </li>
  )
}

function UploadDocument({
  api,
  admin,
  contractId,
  document: d,
  uploaded,
  onDone,
}: {
  api: StaffApi
  admin: boolean
  contractId: string
  document: DraftDocument
  uploaded: boolean
  onDone: () => void
}) {
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const name = documentName(d.doc_type)
  const upload = async () => {
    if (!file) return
    setProblem(null)
    try {
      await api.uploadDocument(contractId, d.doc_type as DocType, file)
      onDone()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  return (
    <li>
      <strong>{name[0].toUpperCase() + name.slice(1)}</strong>
      <a href={d.url} target="_blank" rel="noopener noreferrer">
        Open the link
      </a>
      {uploaded && <span className={staff.meta}>Uploaded: run again to read it.</span>}
      {admin && (
        <div className={styles.review}>
          <label className={form.label} htmlFor={id}>
            The saved PDF
          </label>
          <input
            id={id}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            className={page.secondary}
            disabled={!file}
            onClick={() => void upload()}
          >
            Upload
          </button>
        </div>
      )}
      {problem && <span className={form.problem}>{problem}</span>}
    </li>
  )
}
