import { useEffect, useMemo, useState } from 'react'
import { photoUrl, publishedReports, type PublishedReport } from '../api/feed'
import page from '../components/Page.module.css'
import { ReportListControls } from '../components/ReportListControls'
import type { PublicData } from '../data'
import { shortDate } from '../format/timeline'
import { searchAndSort, type ReportSort } from '../state/reportList'
import styles from './ReportsView.module.css'
import { Busy } from '../components/Busy'

const PAGE = 20

/**
 * The Reports view, beside Map and Table: published citizen reports, each a citizen's account
 * checked by a reviewer, never a finding. The map's filters apply through each report's project;
 * clicking a project opens its card here. Spec: docs/specs/A12-B8-reports.md (6).
 */
export function ReportsView({
  data,
  keep,
  query,
  onQuery,
  onOpen,
  beside = false,
  mine,
}: {
  data: PublicData
  /** The filters' result (one flag per project), or null with no filter on. */
  keep: Uint8Array | null
  query: string
  onQuery: (query: string) => void
  onOpen: (index: number) => void
  /** A project's card is open: the list moves aside for it. */
  beside?: boolean
  /** The visitor's own published report (from the track page): first, and marked. */
  mine?: number
}) {
  const [reports, setReports] = useState<PublishedReport[] | null>(null)
  const [index, setIndex] = useState<Map<string, number> | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [sort, setSort] = useState<ReportSort>('newest')
  const [shownCount, setShownCount] = useState(PAGE)

  useEffect(() => {
    let cancelled = false
    Promise.all([publishedReports(), data.ids()])
      .then(([list, ids]) => {
        if (cancelled) return
        setReports(list)
        setIndex(new Map(ids.map((id, i) => [id, i])))
      })
      .catch(() => !cancelled && setProblem('The reports couldn’t be loaded. Please try again.'))
    return () => {
      cancelled = true
    }
  }, [data])

  // With filters on, a report counts when its project is among those the filters keep.
  const filtered = useMemo(() => {
    if (!reports || !index) return []
    if (!keep) return reports
    return reports.filter((r) => {
      const i = r.contract_id ? index.get(r.contract_id) : undefined
      return i !== undefined && keep[i] === 1
    })
  }, [reports, index, keep])
  const sorted = searchAndSort(
    filtered,
    (r) => ({
      at: r.published_at,
      place: r.place_name,
      project: r.contract_id,
      text: r.body,
    }),
    query,
    sort,
  )
  const matching = mine
    ? [...sorted.filter((r) => r.report_id === mine), ...sorted.filter((r) => r.report_id !== mine)]
    : sorted

  return (
    <section className={styles.panel} data-beside={beside} aria-label="Published citizen reports">
      <p className={styles.note}>
        Citizens’ accounts of what they saw, checked by a reviewer who removed names, faces, and
        plate numbers. A report is not a finding of wrongdoing.
      </p>
      {problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : !reports ? (
        <p className={styles.note}>
          <Busy>Loading the reports…</Busy>
        </p>
      ) : reports.length === 0 ? (
        <p className={styles.note}>No reports published yet.</p>
      ) : (
        <>
          <ReportListControls
            query={query}
            onQuery={(q) => {
              onQuery(q)
              setShownCount(PAGE)
            }}
            sort={sort}
            onSort={setSort}
            shown={matching.length}
            total={reports.length}
          />
          {keep && (
            <p className={styles.note} data-testid="reports-filtered">
              {filtered.length.toLocaleString('en-PH')} of {reports.length.toLocaleString('en-PH')}{' '}
              reports are about projects that match the filters.
            </p>
          )}
          <div className={styles.scroll}>
            <ol className={styles.feed} aria-label="Published reports">
              {matching.slice(0, shownCount).map((r) => (
                <Report
                  key={r.report_id}
                  report={r}
                  yours={r.report_id === mine}
                  onOpen={() => {
                    const i = r.contract_id ? index?.get(r.contract_id) : undefined
                    if (i !== undefined) onOpen(i)
                  }}
                />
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
          </div>
        </>
      )}
    </section>
  )
}

function Report({
  report,
  yours = false,
  onOpen,
}: {
  report: PublishedReport
  yours?: boolean
  onOpen: () => void
}) {
  return (
    <li className={styles.report} data-yours={yours}>
      <p className={styles.meta}>
        {yours && <span className={styles.yours}>Your report</span>}
        {shortDate(report.published_at.slice(0, 10))}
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
        {report.contract_id && (
          <>
            About project{' '}
            <button type="button" className={styles.project} onClick={onOpen}>
              {report.contract_id}
            </button>{' '}
            ·{' '}
          </>
        )}
        One citizen’s account, not a finding
      </p>
    </li>
  )
}
