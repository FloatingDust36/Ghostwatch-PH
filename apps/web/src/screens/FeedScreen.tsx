import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { photoUrl, publishedReports, type PublishedReport } from '../api/feed'
import { KIND_LABELS } from '../api/reports'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { ReportListControls } from '../components/ReportListControls'
import { shortDate } from '../format/timeline'
import { searchAndSort, type ReportSort } from '../state/reportList'
import { useTheme } from '../theme/useTheme'
import form from './ReportScreen.module.css'
import styles from './FeedScreen.module.css'

const PAGE = 20

/**
 * What citizens have reported, after moderation: one citizen's account each, never a finding.
 * Search and sort work on the newest 500; ?project=ID shows one project's. Spec 6.
 */
export function FeedScreen() {
  const { theme, toggle } = useTheme()
  const { project } = useSearch({ from: '/reports' })
  const navigate = useNavigate({ from: '/reports' })
  const [reports, setReports] = useState<PublishedReport[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<ReportSort>('newest')
  const [shownCount, setShownCount] = useState(PAGE)

  useEffect(() => {
    let cancelled = false
    publishedReports(project)
      .then((list) => !cancelled && setReports(list))
      .catch((error: unknown) => !cancelled && setProblem(String((error as Error).message)))
    return () => {
      cancelled = true
    }
  }, [project])

  const matching = reports
    ? searchAndSort(
        reports,
        (r) => ({
          at: r.published_at,
          place: r.place_name,
          project: r.contract_id,
          text: r.body,
          kind: r.kind && KIND_LABELS[r.kind],
        }),
        query,
        sort,
      )
    : []

  return (
    <div className={page.page}>
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/report" className={page.secondary}>
          Report a project
        </Link>
      </PageBar>
      <main className={form.main}>
        <h1 className={form.title}>Citizen reports</h1>
        <p className={form.lead}>
          What people have seen at public works projects. Each one is a citizen’s account, checked
          by a reviewer who removed names, faces, and plate numbers before publishing. A report is
          not a finding of wrongdoing.
        </p>
        {project && (
          <p className={styles.filter}>
            Reports about project <strong>{project.toUpperCase()}</strong> ·{' '}
            <button type="button" onClick={() => void navigate({ search: {} })}>
              Show all reports
            </button>
          </p>
        )}
        {problem ? (
          <p className={form.problem} role="alert">
            {problem}
          </p>
        ) : !reports ? (
          <p className={form.hint}>Loading the reports…</p>
        ) : reports.length === 0 ? (
          <p className={form.hint}>
            {project ? 'No published reports about this project yet.' : 'No reports published yet.'}
          </p>
        ) : (
          <>
            <ReportListControls
              query={query}
              onQuery={(q) => {
                setQuery(q)
                setShownCount(PAGE)
              }}
              sort={sort}
              onSort={setSort}
              shown={matching.length}
              total={reports.length}
            />
            <ol className={styles.feed} aria-label="Published reports">
              {matching.slice(0, shownCount).map((r) => (
                <Report key={r.report_id} report={r} />
              ))}
            </ol>
            {matching.length > shownCount && (
              <button
                type="button"
                className={page.secondary}
                onClick={() => setShownCount((n) => n + PAGE)}
              >
                Show more
              </button>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function Report({ report }: { report: PublishedReport }) {
  return (
    <li className={styles.report}>
      <p className={styles.meta}>
        {shortDate(report.published_at.slice(0, 10))}
        {report.kind && ` · ${KIND_LABELS[report.kind]}`}
      </p>
      <p className={styles.place}>{report.place_name ?? 'Place not named'}</p>
      <p className={styles.body}>{report.body}</p>
      {report.photo_paths.length > 0 && (
        <div className={styles.photos}>
          {report.photo_paths.map((path, k) => (
            <a key={path} href={photoUrl(path)} target="_blank" rel="noreferrer">
              <img src={photoUrl(path)} alt={`Photo ${k + 1} with this report`} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      <p className={styles.meta}>
        {report.contract_id ? (
          <>
            About project{' '}
            <Link to="/map" search={{ project: report.contract_id }}>
              {report.contract_id}
            </Link>{' '}
            ·{' '}
          </>
        ) : null}
        One citizen’s account, not a finding
      </p>
    </li>
  )
}
