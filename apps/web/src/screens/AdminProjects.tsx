import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Skeleton } from '../components/Skeleton'
import type { StaffApi, WorkingItem, WorkingSet } from '../api/staff'
import { shortDate } from '../format/timeline'
import { useFetchProgress } from '../state/dpwhFetch'
import { useRunner } from '../state/runner'
import form from './ReportScreen.module.css'
import styles from './AdminProjects.module.css'
import staff from './StaffScreen.module.css'
import { ComparePanel } from './ComparePanel'
import { FetchPanel } from './FetchPanel'
import { MapBuildPanel } from './MapBuildPanel'
import { COMPARISON_LABELS, messageOf, runnerSeen, STATE_LABELS } from './projectWords'
import { StepsDrawer } from './StepsDrawer'
import {
  changeChoices,
  changeLabel,
  inSince,
  matchesChange,
  SINCE_CHOICES,
  type Since,
} from './projectFilters'
import { StageFilter, type Stage } from './StageFilter'

/**
 * The admin screen's projects (A17, docs/specs/A17-import-run-publish.md): the list of fetched
 * projects, each with the button for its next step (process, review, publish).
 * An administrator's open page runs the queued projects (ADR 0031); the server checks every request.
 */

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
  useRunner(api, admin) // this page runs the queued projects while it is open
  return <div className={styles.area}>{children}</div>
}

/** For watchers who can't run projects: whether an administrator's page is running them. */
export function RunnerSeen({ running }: { running: boolean }) {
  return (
    <p className={styles.worker} data-running={running} role="status">
      {running
        ? 'An administrator’s page is running the queued projects.'
        : 'Queued projects wait until an administrator opens this tab.'}
    </p>
  )
}

/** The stage a project's next action belongs to (every project has been fetched). */
function stageOf(p: WorkingItem): Stage {
  if (p.state === 'draft') return (p.pending ?? 1) === 0 ? 'publish' : 'review'
  return 'process'
}

type SortKey = 'contract_id' | 'updated_at'

/** How long a newly found project keeps its highlight. */
const FRESH_MS = 6000
/** How long Publish waits for its second press. */
const CONFIRM_MS = 4000

/**
 * The Import Project dashboard: the fetch beside the list, the list's search with a filter by stage
 * (All, Process, Review, Publish), and in each row the button for its next step. The list is read again
 * every few seconds, so runs move along on their own and new finds appear (highlighted).
 */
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
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [picked, setPicked] = useState<Stage | null>(null)
  const searchBox = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [change, setChange] = useState('')
  const [since, setSince] = useState<Since>('any')
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({
    key: 'updated_at',
    down: true,
  })
  const [comparing, setComparing] = useState<string | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [stepsFor, setStepsFor] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const known = useRef<Set<string> | null>(null)
  const runner = useRunner(api, admin)
  // Work goes through the Fetch stage while it runs, not while it is paused.
  const progress = useFetchProgress()
  const fetching = progress.running && !progress.paused

  useEffect(() => {
    let live = true
    const timers: number[] = []
    const load = () =>
      api
        .projects()
        .then((value) => {
          if (!live) return
          setSet({ value, runner: runnerSeen(value.worker_seen_at) })
          const ids = value.projects.map((p) => p.contract_id)
          // The first read only learns what is there; after it, anything unseen is a new find.
          const added = known.current ? ids.filter((id) => !known.current!.has(id)) : []
          known.current = new Set(ids)
          if (added.length) {
            setFresh((old) => new Set([...old, ...added]))
            timers.push(
              window.setTimeout(
                () => setFresh((old) => new Set([...old].filter((id) => !added.includes(id)))),
                FRESH_MS,
              ),
            )
          }
        })
        .catch((error: unknown) => live && setProblem(messageOf(error)))
    void load()
    const timer = window.setInterval(() => void load(), 4000)
    return () => {
      live = false
      window.clearInterval(timer)
      timers.forEach((id) => window.clearTimeout(id))
    }
  }, [api, version])

  const refresh = () => setVersion((v) => v + 1)
  // A project's fetched JSON, in a new tab: the tab opens at once (so a pop-up blocker allows it)
  // and goes to the record when it arrives.
  const openRecord = (id: string) => {
    const tab = window.open('', '_blank')
    if (!tab) {
      setProblem('Allow pop-ups for this site to open the record in a new tab.')
      return
    }
    tab.document.title = id
    tab.document.body.textContent = 'Loading…'
    api
      .fetchedRecord(id)
      .then((blob) => {
        tab.location.href = URL.createObjectURL(new Blob([blob], { type: 'application/json' }))
      })
      .catch((error: unknown) => {
        tab.close()
        setProblem(messageOf(error))
      })
  }
  // Process: queue the project; its steps slide in from the right as it runs.
  const process = async (id: string) => {
    setProblem(null)
    setNotice(null)
    setStepsFor(id)
    try {
      await api.run([id])
      refresh()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  // Publish: the first press asks, the second (within a few seconds) publishes.
  const publish = async (id: string) => {
    if (confirming !== id) {
      setConfirming(id)
      window.setTimeout(() => setConfirming((now) => (now === id ? null : now)), CONFIRM_MS)
      return
    }
    setConfirming(null)
    setProblem(null)
    try {
      await api.publishProject(id)
      setNotice(`${id} is on the map.`)
      refresh()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  // A published project is on the map: it leaves this list.
  const projects = useMemo(
    () => (set?.value.projects ?? []).filter((p) => p.state !== 'published'),
    [set],
  )
  const counts = useMemo(() => {
    const found: Record<Stage | 'all', number> = {
      all: projects.length,
      process: 0,
      review: 0,
      publish: 0,
    }
    for (const p of projects) found[stageOf(p)]++
    return found
  }, [projects])
  const changes = useMemo(() => {
    const choices = changeChoices(projects)
    // The chosen one stays offered even if no project has it now.
    return change === '' || choices.some((c) => c.value === change)
      ? choices
      : [...choices, { value: change, label: change.replace(/^field:/, 'Changed ') }]
  }, [projects, change])
  const filtered = picked !== null || query.trim() !== '' || change !== '' || since !== 'any'
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase()
    const list = projects.filter(
      (p) =>
        (picked === null || stageOf(p) === picked) &&
        matchesChange(p, change) &&
        inSince(p.updated_at, since) &&
        (!words ||
          p.contract_id.toLowerCase().includes(words) ||
          (p.description ?? '').toLowerCase().includes(words)),
    )
    const sign = sort.down ? -1 : 1
    return list.sort((x, y) =>
      sort.key === 'contract_id'
        ? sign * x.contract_id.localeCompare(y.contract_id)
        : sign * x.updated_at.localeCompare(y.updated_at),
    )
  }, [projects, picked, query, change, since, sort])

  if (!set && problem) return <p className={form.problem}>{problem}</p>
  if (!set) return <Skeleton label="Loading the projects" shape="table" count={6} />

  const sortBy = (key: SortKey) =>
    setSort((old) => ({ key, down: old.key === key ? !old.down : key === 'updated_at' }))
  const heading = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.down ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className={styles.sorter} onClick={() => sortBy(key)}>
        {label}
        <span aria-hidden="true">{sort.key === key ? (sort.down ? '↓' : '↑') : ''}</span>
      </button>
    </th>
  )

  return (
    <div className={styles.workspace} data-solo={!admin}>
      {comparing && (
        <ComparePanel
          key={comparing}
          api={api}
          contractId={comparing}
          onClose={() => setComparing(null)}
          onViewJson={() => openRecord(comparing)}
        />
      )}
      {stepsFor && (
        <StepsDrawer
          key={stepsFor}
          api={api}
          contractId={stepsFor}
          runner={runner}
          onClose={() => setStepsFor(null)}
          onRunAgain={() => void process(stepsFor)}
        />
      )}
      {admin && (
        <aside className={styles.side}>
          <FetchPanel api={api} />
        </aside>
      )}
      <div className={styles.projects}>
        {admin && <MapBuildPanel api={api} />}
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
        <div className={styles.toolbar}>
          <form
            className={styles.search}
            role="search"
            data-empty={projects.length === 0}
            onSubmit={(event) => {
              event.preventDefault()
              searchBox.current?.focus()
            }}
          >
            <input
              ref={searchBox}
              type="search"
              className={styles.searchInput}
              placeholder="Search projects"
              aria-label="Search the projects"
              value={query}
              disabled={projects.length === 0}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button
              type="submit"
              className={styles.searchButton}
              aria-label="Search"
              disabled={projects.length === 0}
            >
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                <circle
                  cx="8.5"
                  cy="8.5"
                  r="5.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path
                  d="M12.7 12.7 17 17"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </form>
          <StageFilter
            counts={counts}
            picked={picked}
            onPick={setPicked}
            fetching={fetching}
            processing={runner.contractId !== null}
            disabled={projects.length === 0}
          />
          <select
            className={styles.select}
            aria-label="Filter by what changed"
            value={change}
            disabled={projects.length === 0}
            onChange={(event) => setChange(event.target.value)}
          >
            {changes.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
          <select
            className={styles.select}
            aria-label="Filter by when it was updated"
            value={since}
            disabled={projects.length === 0}
            onChange={(event) => setSince(event.target.value as Since)}
          >
            {SINCE_CHOICES.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>
        {projects.length === 0 ? (
          <p className={styles.empty}>
            Nothing yet. New and changed projects appear here as the fetch finds them.
          </p>
        ) : (
          <>
            <p className={styles.showing} role="status">
              {filtered
                ? `Showing ${shown.length} of ${projects.length}`
                : `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`}
            </p>
            {shown.length === 0 ? (
              <p className={styles.empty}>
                No project matches.{' '}
                <button
                  type="button"
                  className={styles.open}
                  onClick={() => {
                    setPicked(null)
                    setQuery('')
                    setChange('')
                    setSince('any')
                  }}
                >
                  Show All
                </button>
              </p>
            ) : (
              <div className={staff.scroll}>
                <table className={staff.table} aria-label="Projects in the working set">
                  <thead>
                    <tr>
                      {heading('contract_id', 'Contract ID')}
                      <th>Description</th>
                      <th>Changes</th>
                      <th>Action</th>
                      {heading('updated_at', 'Updated')}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <ProjectRow
                        key={p.contract_id}
                        project={p}
                        admin={admin}
                        comparing={comparing === p.contract_id}
                        fresh={fresh.has(p.contract_id)}
                        confirming={confirming === p.contract_id}
                        onCompare={() => setComparing(p.contract_id)}
                        onProcess={() => void process(p.contract_id)}
                        onSteps={() => setStepsFor(p.contract_id)}
                        onReview={() => {
                          setStepsFor(null)
                          onOpen(p.contract_id)
                        }}
                        onPublish={() => void publish(p.contract_id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** The button for a project's next step: Process, then Review, then Publish. */
function ActionButton({
  project: p,
  confirming,
  onProcess,
  onSteps,
  onReview,
  onPublish,
}: {
  project: WorkingItem
  confirming: boolean
  onProcess: () => void
  onSteps: () => void
  onReview: () => void
  onPublish: () => void
}) {
  const label = (word: string) => `${word} ${p.contract_id}`
  switch (p.state) {
    case 'ready':
      return (
        <button
          type="button"
          className={styles.act}
          data-tone="process"
          aria-label={label('Process')}
          onClick={onProcess}
        >
          Process
        </button>
      )
    case 'failed':
      return (
        <button
          type="button"
          className={styles.act}
          data-tone="retry"
          aria-label={label('Retry')}
          onClick={onProcess}
        >
          Retry
        </button>
      )
    case 'queued':
      return (
        <button
          type="button"
          className={styles.act}
          data-tone="wait"
          aria-label={label('Waiting to process')}
          onClick={onSteps}
        >
          <span className={styles.spinner} aria-hidden="true" />
          Waiting
        </button>
      )
    case 'running':
      return (
        <button
          type="button"
          className={styles.act}
          data-tone="busy"
          aria-label={label('Processing')}
          onClick={onSteps}
        >
          <span className={styles.spinner} aria-hidden="true" />
          Processing
        </button>
      )
    case 'draft':
      return (p.pending ?? 1) === 0 ? (
        <button
          type="button"
          className={styles.act}
          data-tone="publish"
          data-confirming={confirming}
          aria-label={label('Publish')}
          onClick={onPublish}
        >
          {confirming ? 'Publish? Press Again' : 'Publish'}
        </button>
      ) : (
        <button
          type="button"
          className={styles.act}
          data-tone="review"
          aria-label={label('Review')}
          onClick={onReview}
        >
          Review
        </button>
      )
    default:
      return null
  }
}

function ProjectRow({
  project: p,
  admin,
  comparing,
  fresh,
  confirming,
  onCompare,
  onProcess,
  onSteps,
  onReview,
  onPublish,
}: {
  project: WorkingItem
  admin: boolean
  comparing: boolean
  fresh: boolean
  confirming: boolean
  onCompare: () => void
  onProcess: () => void
  onSteps: () => void
  onReview: () => void
  onPublish: () => void
}) {
  const changes = p.changes ?? []
  const summary = changes.length
    ? changes.map(changeLabel).join(', ')
    : COMPARISON_LABELS[p.comparison]
  return (
    <tr className={styles.row} data-fresh={fresh} data-comparing={comparing}>
      <td>
        <span className={styles.id}>{p.contract_id}</span>
        {fresh && <span className={styles.found}>Just found</span>}
      </td>
      <td className={styles.description}>{p.description ?? 'Shown after its first run'}</td>
      <td>
        <div className={styles.changes}>
          <span>{summary}</span>
          {admin && changes.length > 0 && (
            <button
              type="button"
              className={styles.compare}
              aria-pressed={comparing}
              aria-label={`Changes in ${p.contract_id}: ${summary}`}
              onClick={onCompare}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                <path
                  d="M2 5h10M9 2l3 3-3 3M14 11H4m3 3l-3-3 3-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Compare
            </button>
          )}
        </div>
      </td>
      <td>
        {admin ? (
          <ActionButton
            project={p}
            confirming={confirming}
            onProcess={onProcess}
            onSteps={onSteps}
            onReview={onReview}
            onPublish={onPublish}
          />
        ) : (
          STATE_LABELS[p.state]
        )}
      </td>
      <td>{shortDate(p.updated_at.slice(0, 10))}</td>
    </tr>
  )
}
