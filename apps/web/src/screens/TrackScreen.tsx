import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { ReportError, STATUS_LABELS, trackReport, type TrackedReport } from '../api/reports'
import { Backdrop } from '../components/Backdrop'
import { Kicker } from '../components/Kicker'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { shortDate } from '../format/timeline'
import { forgetReport, myReports } from '../state/myReports'
import { useTheme } from '../theme/useTheme'
import styles from './ReportScreen.module.css'
import track from './TrackScreen.module.css'
import { Busy } from '../components/Busy'

/** What each status means to the person who sent the report. */
const MEANING = {
  received: 'Your report arrived. A reviewer will read it.',
  under_review: 'A reviewer is reading your report.',
  published: 'Your report is public, after names and faces were removed.',
  not_published: 'Your report wasn’t published.',
  closed: 'Your report is closed.',
} as const

/** Statuses still waiting for a reviewer. */
const OPEN: string[] = ['received', 'under_review']

/**
 * Follow a report by its tracking code: its status, its history, and the published version.
 * "My reports" lists the codes sent from this browser. Spec: docs/specs/A12-B8-reports.md (3).
 */
export function TrackScreen() {
  const { theme, toggle } = useTheme()
  const { code: linked } = useSearch({ from: '/track' })
  const navigate = useNavigate({ from: '/track' })
  const ids = useId()
  const [typed, setTyped] = useState(linked ?? '')
  const [result, setResult] = useState<
    { code: string; report: TrackedReport | null; error?: string } | undefined
  >()

  // The code in the link (from "Track it", or a shared link) is looked up at once.
  useEffect(() => {
    if (!linked) return
    let cancelled = false
    trackReport(linked)
      .then((report) => !cancelled && setResult({ code: linked, report }))
      .catch(
        (error: unknown) =>
          !cancelled &&
          setResult({
            code: linked,
            report: null,
            error: error instanceof ReportError ? error.message : 'Couldn’t check the report.',
          }),
      )
    return () => {
      cancelled = true
    }
  }, [linked])

  // Looking up the code in the link until its answer arrives.
  const loading = linked !== undefined && result?.code !== linked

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
          <div className={styles.find}>
            <input
              id={`${ids}-code`}
              className={styles.input}
              placeholder="GW-XXXXX-XXXXX"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <button type="submit" className={page.primary} disabled={loading}>
              {loading ? <Busy>Checking…</Busy> : 'Check'}
            </button>
          </div>
        </form>

        {result && !loading && (
          <Result code={result.code} report={result.report} error={result.error} />
        )}
        <MyReports
          current={result?.code}
          gone={result && !loading && !result.report && !result.error ? result.code : undefined}
        />
      </main>
    </div>
  )
}

function Result({
  code,
  report,
  error,
}: {
  code: string
  report: TrackedReport | null
  error?: string
}) {
  if (error) {
    return (
      <p className={styles.problem} role="alert">
        {error}
      </p>
    )
  }
  if (!report) {
    return (
      <p className={styles.problem} role="alert">
        No report has the code {code}. Check it and try again.
      </p>
    )
  }
  const last = report.history.at(-1)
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
      {report.published && (
        <div className={track.published}>
          <h2>As published</h2>
          <p>{report.published.body}</p>
          <p className={styles.hint}>
            {[
              report.published.place_name,
              report.published.contract_id && `Project ${report.published.contract_id}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className={styles.hint}>
            One citizen’s account, checked by a reviewer before publishing. Not a finding of
            wrongdoing.
          </p>
        </div>
      )}
    </section>
  )
}

/** The codes sent from this browser, newest first. A code no report has any more (it was taken
 * down) drops off the list once it is checked; any code can be forgotten by hand. */
function MyReports({ current, gone }: { current?: string; gone?: string }) {
  const [all, setList] = useState(myReports)
  // Kept in step with the browser's storage; the list shown leaves it out at once.
  useEffect(() => {
    if (gone) forgetReport(gone)
  }, [gone])
  const list = gone ? all.filter((r) => r.code.toUpperCase() !== gone.trim().toUpperCase()) : all
  if (list.length === 0) return null
  return (
    <section className={track.mine} aria-labelledby="my-reports">
      <h2 id="my-reports">My reports</h2>
      <p className={styles.hint}>Sent from this browser. Only this device keeps this list.</p>
      <ul>
        {list.map((r) => (
          <li key={r.code}>
            <Link
              to="/track"
              search={{ code: r.code }}
              aria-current={r.code === current ? 'true' : undefined}
            >
              {r.code}
            </Link>
            <span>sent {shortDate(r.sentAt.slice(0, 10))}</span>
            <button
              type="button"
              className={track.forget}
              aria-label={`Forget ${r.code}`}
              title="Forget this code"
              onClick={() => setList(forgetReport(r.code))}
            >
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
