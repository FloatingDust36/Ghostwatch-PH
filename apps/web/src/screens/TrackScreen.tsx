import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  ReportError,
  STATUS_LABELS,
  trackReports,
  type ReportStatus,
  type TrackedReport,
} from '../api/reports'
import { Backdrop } from '../components/Backdrop'
import { Busy } from '../components/Busy'
import { Kicker } from '../components/Kicker'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { shortDate } from '../format/timeline'
import { forgetReport, myReports, type MyReport } from '../state/myReports'
import { useTheme } from '../theme/useTheme'
import styles from './ReportScreen.module.css'
import track from './TrackScreen.module.css'

/** What each status means to the person who sent the report. */
const MEANING = {
  received: 'Your report arrived. A reviewer will read it.',
  under_review: 'A reviewer is reading your report.',
  published: 'Your report is public, after names and faces were removed.',
  not_published: 'Your report wasn’t published.',
  closed: 'Your report is closed.',
} as const

/** Statuses still waiting for a reviewer. */
const OPEN: ReportStatus[] = ['received', 'under_review']

/** How often the page checks again while it is open (ADR 0047's round, plan item 17). */
const CHECK_EVERY_MS = 15_000

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()

/** What is known about each code: its report, null when no report has it, or not yet checked. */
type Known = Map<string, TrackedReport | null>

/**
 * Follow reports by their tracking codes: "My reports" lists the codes sent from this browser
 * with their status, kept up to date while the page is open; one opens below with its history
 * and, once published, a way to see it on the map. Spec: docs/specs/A12-B8-reports.md (3).
 */
export function TrackScreen() {
  const { theme, toggle } = useTheme()
  const { code: linked } = useSearch({ from: '/track' })
  const navigate = useNavigate({ from: '/track' })
  const ids = useId()
  const [typed, setTyped] = useState(linked ?? '')
  const [saved, setSaved] = useState<MyReport[]>(myReports)
  const [known, setKnown] = useState<Known>(new Map())
  const [problem, setProblem] = useState<string | null>(null)

  // Every code on this page in one request: the saved ones, and the one opened.
  const codes = [...saved.map((r) => r.code)]
  if (linked && !codes.some((c) => same(c, linked))) codes.push(linked)
  const key = codes.join(' ')

  // Checked at once, then again every 15 seconds while the page is open and showing.
  useEffect(() => {
    const list = key ? key.split(' ') : []
    if (list.length === 0) return
    let live = true
    const check = () =>
      trackReports(list)
        .then((answers) => {
          if (!live) return
          setProblem(null)
          setKnown(new Map(answers.map((a) => [a.code.trim().toUpperCase(), a.report])))
          // A saved code no report has any more (it was taken down) leaves the list.
          for (const a of answers) if (a.report === null) forgetReport(a.code)
          setSaved(myReports())
        })
        .catch((error: unknown) => {
          if (live) {
            setProblem(
              error instanceof ReportError ? error.message : 'Couldn’t check your reports.',
            )
          }
        })
    void check()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check()
    }, CHECK_EVERY_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [key])

  const lookup = (code: string) => known.get(code.trim().toUpperCase())
  const opened = linked ? lookup(linked) : undefined
  const loading = linked !== undefined && opened === undefined && !problem

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (typed.trim()) void navigate({ search: { code: typed.trim() } })
  }

  return (
    <div className={page.page}>
      <Backdrop />
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/report" className={page.secondary}>
          Report a project
        </Link>
      </PageBar>
      <main className={styles.main}>
        <Kicker fil="Subaybayan" eng="Track" />
        <h1 className={styles.title}>Track a report</h1>
        <p className={styles.lead}>Enter the code you got when you sent your report.</p>

        <form className={track.lookup} onSubmit={submit}>
          <label className={styles.label} htmlFor={`${ids}-code`}>
            Tracking code
          </label>
          <div className={track.box}>
            <input
              id={`${ids}-code`}
              className={track.input}
              placeholder="GW-XXXXX-XXXXX"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <button type="submit" className={track.check} disabled={loading || !typed.trim()}>
              {loading ? <Busy>Checking…</Busy> : 'Check'}
            </button>
          </div>
        </form>

        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}

        <MyReports
          saved={saved}
          lookup={lookup}
          current={linked}
          onForget={(code) => setSaved(forgetReport(code))}
        />

        {linked && opened === null && (
          <p className={styles.problem} role="alert">
            No report has the code {linked}. Check it and try again.
          </p>
        )}
        {linked && opened && <Result report={opened} />}
      </main>
    </div>
  )
}

/** The project a report is about, as far as is known. */
function projectOf(report: TrackedReport): string | null {
  return report.published?.contract_id ?? report.matched_contract_id
}

/** The codes sent from this browser, newest first, each with where its report is now. */
function MyReports({
  saved,
  lookup,
  current,
  onForget,
}: {
  saved: MyReport[]
  lookup: (code: string) => TrackedReport | null | undefined
  current?: string
  onForget: (code: string) => void
}) {
  const navigate = useNavigate({ from: '/track' })
  if (saved.length === 0) return null
  return (
    <section className={track.mine} aria-labelledby="my-reports">
      <div className={track.mineHead}>
        <div>
          <h2 id="my-reports">My reports</h2>
          <p className={styles.hint}>
            Sent from this browser, kept only on this device. Checked again every 15 seconds.
          </p>
        </div>
        <Link to="/report" className={page.primary}>
          Send another report
        </Link>
      </div>
      <div className={track.scroll}>
        <table className={track.table}>
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col" className={track.wide}>
                Sent
              </th>
              <th scope="col">Status</th>
              <th scope="col">Project</th>
              <th scope="col" className={track.wide}>
                Last change
              </th>
              <th scope="col">
                <span className={track.hidden}>Forget</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {saved.map((r) => {
              const report = lookup(r.code)
              const open = current !== undefined && same(r.code, current)
              const show = () => void navigate({ search: { code: r.code } })
              return (
                <tr key={r.code} aria-current={open || undefined} onClick={show}>
                  <td>
                    <Link
                      to="/track"
                      search={{ code: r.code }}
                      className={track.code}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {r.code}
                    </Link>
                  </td>
                  <td className={track.wide}>{shortDate(r.sentAt.slice(0, 10))}</td>
                  <td>
                    {report ? (
                      <span className={track.status} data-status={report.status}>
                        {STATUS_LABELS[report.status]}
                      </span>
                    ) : (
                      <span className={track.pending} aria-label="Checking">
                        …
                      </span>
                    )}
                  </td>
                  <td>
                    {report ? (projectOf(report) ?? <span className={track.none}>—</span>) : ''}
                  </td>
                  <td className={track.wide}>
                    {report?.history.at(-1) && shortDate(report.history.at(-1)!.at.slice(0, 10))}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={track.forget}
                      aria-label={`Forget ${r.code}`}
                      title="Forget this code"
                      onClick={(event) => {
                        event.stopPropagation()
                        onForget(r.code)
                      }}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden>
                        <path d="M4 4l8 8M12 4l-8 8" />
                      </svg>
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** One report: where it is, what that means, its history, and the published version. */
function Result({ report }: { report: TrackedReport }) {
  const last = report.history.at(-1)
  const published = report.published
  return (
    <section className={track.result} aria-label="Your report" data-testid="track-result">
      <p className={track.status} data-status={report.status}>
        {STATUS_LABELS[report.status]}
      </p>
      <p>{MEANING[report.status]}</p>
      <p data-testid="track-match">
        {report.matched_contract_id
          ? `Project ${report.matched_contract_id}${OPEN.includes(report.status) ? ', to be confirmed by a reviewer' : ''}.`
          : OPEN.includes(report.status)
            ? 'A reviewer will find the project it’s about.'
            : 'No project was named.'}
      </p>
      {report.status === 'not_published' && last?.reason && (
        <p>
          <strong>Why:</strong> {last.reason}
        </p>
      )}
      <ol className={track.history} aria-label="History">
        {report.history.map((step, k) => (
          <li key={k}>
            <span>{STATUS_LABELS[step.status]}</span>
            <time dateTime={step.at}>{shortDate(step.at.slice(0, 10))}</time>
          </li>
        ))}
      </ol>
      {published && (
        <div className={track.published}>
          <h2>As published</h2>
          <p>{published.body}</p>
          <p className={styles.hint}>
            {[published.place_name, published.contract_id && `Project ${published.contract_id}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className={styles.hint}>
            One citizen’s account, checked by a reviewer before publishing. Not a finding of
            wrongdoing.
          </p>
          <Link
            to="/map"
            search={{
              view: 'reports',
              mine: published.report_id,
              ...(published.contract_id ? { project: published.contract_id } : {}),
            }}
            className={page.primary}
          >
            See it on the map
          </Link>
        </div>
      )}
    </section>
  )
}
