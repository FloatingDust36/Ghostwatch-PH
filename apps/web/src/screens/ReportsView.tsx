import { ButtonIcon } from '../components/ButtonIcon'
import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CommentTarget } from '../api/comments'
import { findingCount } from '../api/processing'
import { Busy } from '../components/Busy'
import page from '../components/Page.module.css'
import { ReportListControls } from '../components/ReportListControls'
import type { PublicData } from '../data'
import { searchAndSort } from '../state/reportList'
import { CitizenPost } from './CitizenPost'
import { KINDS, PAGE, mineFirst, type FeedMemory, type Kind } from './kinds'
import { KindSwitch } from './KindSwitch'
import { ProjectPreview } from './PostParts'
import { ProcessingPost } from './ProcessingPost'
import styles from './ReportsView.module.css'
import { useFeed, type Feed } from './useFeed'
import { projectPlace } from './useOpenProject'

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
 * The Reports view, beside Map and Table, as a social feed (ADR 0074), with two kinds of post,
 * never mixed: published citizen reports (anonymous), and what processing found in published
 * projects (the AI's findings a watcher accepted). Both take comments. The map's filters apply
 * through each post's project; pressing a project opens it on the map.
 * Spec: docs/specs/A12-B8-reports.md (6).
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
  // The kind picked, for the search it was picked under.
  const [picked, setPicked] = useState(() => memory.read().picked)
  const [sort, setSort] = useState(() => memory.read().sort)
  const [shownCount, setShownCount] = useState(() => memory.read().shown)
  useEffect(() => {
    memory.keep({ picked, sort, shown: shownCount })
  }, [memory, picked, sort, shownCount])

  // With filters on, a post counts when its project is among those the filters keep.
  const { reports, found } = useMemo(() => {
    const kept = (contractId: string | null) => {
      if (!keep) return true
      const i = contractId ? feed.index.get(contractId) : undefined
      return i !== undefined && keep[i] === 1
    }
    return {
      reports: feed.reports.filter((r) => kept(r.contract_id)),
      found: feed.found
        .filter((p) => kept(p.contract_id))
        .map((report) => {
          const i = feed.index.get(report.contract_id)
          return {
            report,
            index: i,
            description: i === undefined ? null : (feed.descriptions[i] ?? null),
            place: i === undefined ? null : projectPlace(data, null, i, null),
          }
        }),
    }
  }, [feed, keep, data])

  const matchingFound = searchAndSort(
    found,
    (p) => ({
      at: p.report.published_at,
      place: p.place,
      project: p.report.contract_id,
      text: [
        p.description,
        ...p.report.record.flatMap((f) => [f.title, f.why]),
        ...(p.report.photos?.findings ?? []).flatMap((f) => [f.title, f.why]),
        ...p.report.documents.flatMap((d) => d.red_flags.flatMap((f) => [f.title, f.why])),
      ].join(' '),
    }),
    query,
    sort,
  )
  const sorted = searchAndSort(
    reports,
    (r) => ({ at: r.published_at, place: r.place_name, project: r.contract_id, text: r.body }),
    query,
    sort,
  )
  const matching = mineFirst(sorted, mine)

  // The kind shown: the one picked, or else citizens' reports. A search that finds nothing in
  // that kind shows the other, when it has something.
  const counts: Record<Kind, number> = {
    citizen: matching.length,
    processing: matchingFound.reduce((n, p) => n + findingCount(p.report), 0),
  }
  const preferred: Kind = mine ? 'citizen' : (picked?.kind ?? 'citizen')
  const other: Kind = preferred === 'citizen' ? 'processing' : 'citizen'
  const kind: Kind =
    picked?.query === query
      ? picked.kind
      : query && counts[preferred] === 0 && counts[other] > 0
        ? other
        : preferred
  const citizen = kind === 'citizen'
  const { name, none } = KINDS.find((k) => k.key === kind)!
  const total = citizen ? feed.reports.length : feed.found.length
  const shown = citizen ? matching.length : matchingFound.length
  const talked = mostDiscussed(
    feed,
    reports,
    found.map((p) => p.report),
  )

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
        <KindSwitch
          stacked
          kind={kind}
          counts={counts}
          onKind={(k) => {
            setPicked({ kind: k, query })
            setShownCount(PAGE)
          }}
        />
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
          count={
            citizen
              ? undefined
              : `${counts.processing} ${counts.processing === 1 ? 'finding' : 'findings'} in ${shown} ${shown === 1 ? 'project' : 'projects'}`
          }
        />
        {keep && (
          <p className={styles.note} data-testid="reports-filtered">
            {citizen
              ? `${reports.length.toLocaleString('en-PH')} of ${total.toLocaleString('en-PH')} reports are about projects that match the filters.`
              : `${found.length.toLocaleString('en-PH')} of ${total.toLocaleString('en-PH')} projects with findings match the filters.`}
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
            {total === 0 && !query ? none : 'Nothing matches your search or filters.'}
          </p>
        ) : (
          <ol aria-label={name}>
            {citizen
              ? matching
                  .slice(0, shownCount)
                  .map((r) => (
                    <CitizenPost
                      key={r.report_id}
                      report={r}
                      comments={feed.comments.get(`report:${r.report_id}`) ?? []}
                      yours={r.report_id === mine}
                      preview={r.contract_id && preview(r.contract_id)}
                    />
                  ))
              : matchingFound
                  .slice(0, shownCount)
                  .map((p) => (
                    <ProcessingPost
                      key={p.report.contract_id}
                      report={p.report}
                      place={p.place}
                      comments={feed.comments.get(`project:${p.report.contract_id}`) ?? []}
                      preview={preview(p.report.contract_id)}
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
                    {t.reports > 0 && ` · ${t.reports} ${t.reports === 1 ? 'report' : 'reports'}`}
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
function mostDiscussed(feed: Feed, reports: Feed['reports'], found: Feed['found']) {
  const projects = new Map<number, { index: number; comments: number; reports: number }>()
  const add = (contractId: string | null, target: CommentTarget, reported: number) => {
    const index = contractId ? feed.index.get(contractId) : undefined
    if (index === undefined) return
    const sofar = projects.get(index) ?? { index, comments: 0, reports: 0 }
    sofar.comments += feed.comments.get(target)?.length ?? 0
    sofar.reports += reported
    projects.set(index, sofar)
  }
  for (const r of reports) add(r.contract_id, `report:${r.report_id}`, 1)
  for (const p of found) add(p.contract_id, `project:${p.contract_id}`, 0)
  return [...projects.values()]
    .filter((p) => p.comments > 0)
    .sort((a, b) => b.comments - a.comments || b.reports - a.reports)
    .slice(0, TALKED)
}
