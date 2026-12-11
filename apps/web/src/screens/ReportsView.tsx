import { ButtonIcon } from '../components/ButtonIcon'
import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CommentTarget } from '../api/comments'
import { Busy } from '../components/Busy'
import page from '../components/Page.module.css'
import { ReportListControls } from '../components/ReportListControls'
import type { PublicData } from '../data'
import { searchAndSort } from '../state/reportList'
import { CitizenPost } from './CitizenPost'
import { PAGE, mineFirst, type FeedMemory } from './feedMemory'
import { ProjectPreview } from './PostParts'
import styles from './ReportsView.module.css'
import { useFeed, type Feed } from './useFeed'

/** How many projects "Most Discussed" names. */
const TALKED = 5

type Props = {
  data: PublicData
  /** The filters' result (one flag per project), or null with no filter on. */
  keep: Uint8Array | null
  query: string
  onQuery: (query: string) => void
  onOpen: (index: number) => void
  /** Where the visitor was, kept by the screen: read on arriving, written as they go. */
  memory: FeedMemory
  /** The visitor's own published report (from the track page): first, and marked. */
  mine?: number
}

/**
 * The Reports view, beside Map and Table, as a social feed (ADR 0074) of published citizen
 * reports (anonymous), which take comments. What the AI found is not here but on each project's
 * card (ADR 0096). The map's filters apply through each post's project; pressing a project opens
 * it on the map. Spec: docs/specs/A12-B8-reports.md (6).
 */
export function ReportsView(props: Props) {
  const { feed, problem } = useFeed(props.data)
  const view = useRef<HTMLElement>(null)
  const loaded = feed !== null
  const { memory, query } = props
  // Back where they were, once the posts are there (a new search starts at the top).
  const arrivedWith = useRef(query)
  useLayoutEffect(() => {
    const { scroll } = memory.read()
    if (loaded && view.current && scroll.query === arrivedWith.current)
      view.current.scrollTop = scroll.top
  }, [loaded, memory])
  return (
    <section
      ref={view}
      onScroll={(e) => {
        memory.keep({ scroll: { top: e.currentTarget.scrollTop, query } })
      }}
      className={styles.view}
      data-filtered={props.keep !== null}
      aria-label="Reports"
    >
      {feed ? (
        <Posts feed={feed} {...props} />
      ) : problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : (
        <p className={styles.loading}>
          <Busy>Loading the reports…</Busy>
        </p>
      )}
    </section>
  )
}

function Posts({ data, feed, keep, query, onQuery, onOpen, memory, mine }: Props & { feed: Feed }) {
  const [sort, setSort] = useState(() => memory.read().sort)
  const [shownCount, setShownCount] = useState(() => memory.read().shown)
  useEffect(() => {
    memory.keep({ sort, shown: shownCount })
  }, [memory, sort, shownCount])

  // With filters on, a post counts when its project is among those the filters keep.
  const reports = useMemo(
    () =>
      feed.reports.filter((r) => {
        if (!keep) return true
        const i = r.contract_id ? feed.index.get(r.contract_id) : undefined
        return i !== undefined && keep[i] === 1
      }),
    [feed, keep],
  )

  const sorted = searchAndSort(
    reports,
    (r) => ({ at: r.published_at, place: r.place_name, project: r.contract_id, text: r.body }),
    query,
    sort,
  )
  const matching = mineFirst(sorted, mine)
  const total = feed.reports.length
  const shown = matching.length
  const talked = mostDiscussed(feed, reports)

  const preview = (contractId: string) => {
    const i = feed.index.get(contractId)
    return (
      <ProjectPreview
        data={data}
        contractId={contractId}
        index={i}
        description={i === undefined ? null : (feed.descriptions[i] ?? null)}
        onOpen={onOpen}
      />
    )
  }

  return (
    <div className={styles.columns}>
      <aside className={styles.side} aria-label="Find reports">
        <h2>Reports</h2>
        <ReportListControls
          stacked
          query={query}
          onQuery={(q) => {
            onQuery(q)
            setShownCount(PAGE)
          }}
          sort={sort}
          onSort={setSort}
          shown={shown}
          total={total}
        />
        {keep && (
          <p className={styles.note} data-testid="reports-filtered">
            {`${reports.length.toLocaleString('en-PH')} of ${total.toLocaleString('en-PH')} reports are about projects that match the filters.`}
          </p>
        )}
        <Link to="/report" className={`${page.primary} ${styles.report}`}>
          <ButtonIcon name="report" />
          Report a Project
        </Link>
      </aside>

      <div className={styles.feed}>
        {shown === 0 ? (
          <p className={styles.empty}>
            {total === 0 && !query
              ? 'No reports published yet.'
              : 'Nothing matches your search or filters.'}
          </p>
        ) : (
          <ol aria-label="Citizen Reports">
            {matching.slice(0, shownCount).map((r) => (
              <CitizenPost
                key={r.report_id}
                report={r}
                comments={feed.comments.get(`report:${r.report_id}`) ?? []}
                yours={r.report_id === mine}
                preview={r.contract_id && preview(r.contract_id)}
              />
            ))}
          </ol>
        )}
        {shown > shownCount && (
          <button
            type="button"
            className={page.secondary}
            onClick={() => setShownCount((n) => n + PAGE)}
          >
            Show More
          </button>
        )}
      </div>

      {talked.length > 0 && (
        <aside className={styles.talked} aria-labelledby="talked">
          <h2 id="talked">Most Discussed</h2>
          <ol>
            {talked.map((t) => (
              <li key={t.index}>
                <button type="button" onClick={() => onOpen(t.index)}>
                  <strong>{feed.descriptions[t.index]}</strong>
                  <small>
                    {t.comments} {t.comments === 1 ? 'comment' : 'comments'}
                    {` · ${t.reports} ${t.reports === 1 ? 'report' : 'reports'}`}
                  </small>
                </button>
              </li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  )
}

/** The projects with the most comments under their posts, counted here (hard rule 6). */
function mostDiscussed(feed: Feed, reports: Feed['reports']) {
  const projects = new Map<number, { index: number; comments: number; reports: number }>()
  const add = (contractId: string | null, target: CommentTarget) => {
    const index = contractId ? feed.index.get(contractId) : undefined
    if (index === undefined) return
    const sofar = projects.get(index) ?? { index, comments: 0, reports: 0 }
    sofar.comments += feed.comments.get(target)?.length ?? 0
    sofar.reports += 1
    projects.set(index, sofar)
  }
  for (const r of reports) add(r.contract_id, `report:${r.report_id}`)
  return [...projects.values()]
    .filter((p) => p.comments > 0)
    .sort((a, b) => b.comments - a.comments || b.reports - a.reports)
    .slice(0, TALKED)
}
