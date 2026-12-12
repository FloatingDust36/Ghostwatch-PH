import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { DocumentFinding } from '../api/documents'
import { DocumentLink } from '../components/DocumentLink'
import { useFades } from '../components/useFades'
import { Skeleton } from '../components/Skeleton'
import {
  StaffError,
  type DocType,
  type DraftDocument,
  type ReviewStatus,
  type StaffApi,
  type WorkingProject,
} from '../api/staff'
import { documentTitle, RED_FLAG_LABELS } from '../format/redFlags'
import { shortDate } from '../format/timeline'
import { useRunner } from '../state/runner'
import page from '../components/Page.module.css'
import form from './ReportScreen.module.css'
import { RunnerSeen } from './AdminProjects'
import { SitePhotos } from '../components/SitePhotos'
import { CardDetails } from './CardDetails'
import { DocumentViewer, type PageSpot } from './DocumentViewer'
import { MarkList } from './MarkList'
import { CardBand, CardDisclaimer, CardEssentials } from './ProjectCard'
import { useDraftCard } from './useDraftCard'
import { messageOf, REVIEW_ACTIONS, REVIEW_LABELS, runnerSeen } from './projectWords'
import styles from './ProjectReview.module.css'
import fade from '../styles/fade.module.css'
import staff from './StaffScreen.module.css'
import { StepsDrawer } from './StepsDrawer'

/**
 * One project's page, where its draft is reviewed (A17): its own tabs where the watchers page's
 * tabs sit, then the draft's card at the left, exactly as the map's card shows a project, and
 * beside it one part at a time: the red flags; the AI's review of the record; DPWH's photos (the
 * ones the AI reviewed); and the documents (what the AI found in them, with the documents
 * themselves open beside it, and the ones to upload). Under the card are how much is marked, which
 * opens into the list of what to mark, and the Publish button. Each of the AI's findings is
 * Confirmed or Rejected with one press. How the project was processed is one press away (the same
 * steps drawer the list uses). A narrow screen has no room at the side: there the card is a tab of
 * its own and the marking bar stays at the bottom.
 */

/** A part of the page. 'card' is where it opens: beside the card, that is the red flags. */
export type Section = 'card' | 'flags' | 'ai' | 'photos' | 'documents'
const SECTIONS: { key: Section; name: string; group?: Group }[] = [
  { key: 'card', name: 'Project Card' },
  { key: 'flags', name: 'Red Flags', group: 'record' },
  { key: 'ai', name: 'AI Review', group: 'ai' },
  { key: 'photos', name: 'Photo Review', group: 'photos' },
  { key: 'documents', name: 'Documents', group: 'documents' },
]

/** The width from which the card stays at the left (the stylesheet's own breakpoint). */
const WIDE = '(min-width: 1000px)'
function onWidth(changed: () => void) {
  const query = window.matchMedia?.(WIDE)
  query?.addEventListener('change', changed)
  return () => query?.removeEventListener('change', changed)
}
const useWide = () => useSyncExternalStore(onWidth, () => window.matchMedia?.(WIDE).matches ?? true)

/** What each choice means, shown as the button's hint. */
const CHOICES: { status: Exclude<ReviewStatus, 'new'>; hint: string }[] = [
  { status: 'accepted', hint: 'I looked and it holds up.' },
  { status: 'dismissed', hint: 'It does not hold up.' },
]

type Group = 'record' | 'documents' | 'photos' | 'ai'
interface ReviewItem {
  key: string
  group: Group
  title: string
  detail: string
  /** What it rests on: each field by its own name, with its value. */
  evidence?: { name: string; value: string }[]
  /** For a finding in a document: which one, its page, and the passage it rests on. */
  document?: DraftDocument['doc_type']
  page?: number
  quote?: string | null
  /** Where that passage is on the page. */
  marks?: DocumentFinding['red_flags'][number]['marks']
}

/** Each group's name, and what its part says when it has nothing. */
const GROUPS: Record<Group, { name: string; none: string }> = {
  record: { name: 'Red Flags in the Record', none: 'No red flags in this record.' },
  documents: { name: 'Documents', none: 'No documents were reviewed. View the Process says why.' },
  photos: { name: 'Photos', none: 'No photos were reviewed. View the Process says why.' },
  ai: {
    name: 'AI Review of the Record',
    none: 'The AI’s review of the record has nothing to check. View the Process says what it did.',
  },
}

/** What was last gone to: a finding (from the marked list), or a page (by pressing a finding or a
 *  document). */
type Spot = { n: number; key: string | null; to: 'finding' | 'page'; page: PageSpot | null }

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

/** Everything a person marks on a draft, in groups: the same keys the server counts as pending. */
function reviewItems(project: WorkingProject): ReviewItem[] {
  if (!project.draft) return []
  const { record } = project.draft.entry
  const findings = project.draft.documents
    .map(asFinding)
    .filter((d): d is DocumentFinding => d !== null)
  return [
    ...record.red_flags.map((f) => ({
      key: `${f.code}:${f.component ?? ''}:${f.field ?? ''}`,
      group: 'record' as const,
      title: RED_FLAG_LABELS[f.code] ?? f.code,
      detail: '',
      evidence: [
        ...(f.component !== null ? [{ name: 'component', value: String(f.component) }] : []),
        ...(f.field !== null ? [{ name: f.field, value: String(f.value ?? 'none') }] : []),
        ...(f.found !== null ? [{ name: 'found', value: String(f.found) }] : []),
      ],
    })),
    ...findings.flatMap((d) =>
      d.red_flags.map((f) => ({
        key: f.key,
        group: 'documents' as const,
        title: f.title,
        detail: f.why,
        document: d.doc_type,
        page: f.page,
        quote: f.quote,
        marks: f.marks,
        evidence: [
          { name: 'page', value: String(f.page) },
          ...f.fields.map((x) => ({ name: x.path, value: x.value })),
        ],
      })),
    ),
    // The AI's review of DPWH's photos: public only once accepted (ADR 0069).
    ...(record.photo_review?.findings ?? []).map((f) => ({
      key: f.key,
      group: 'photos' as const,
      title: f.title,
      detail: f.why,
      evidence: [{ name: f.photos.length === 1 ? 'photo' : 'photos', value: f.photos.join(', ') }],
    })),
    // The AI's review of the whole record: public only once accepted.
    ...(record.ai_review ?? []).map((f) => ({
      key: f.key,
      group: 'ai' as const,
      title: f.title,
      detail: f.why,
      evidence: f.fields.map((x) => ({ name: x.path, value: x.value })),
    })),
  ]
}

/** One project: its draft to review, and Publish. */
export function ProjectRun({
  api,
  admin,
  contractId,
  section,
  onSection,
  onBack,
}: {
  api: StaffApi
  admin: boolean
  contractId: string
  section: Section
  onSection: (section: Section) => void
  onBack: () => void
}) {
  const [loaded, setLoaded] = useState<{ value: WorkingProject; runner: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState(false)
  const [spot, setSpot] = useState<Spot | null>(null)
  const runner = useRunner(api, admin)
  // The boxes that scroll by themselves, with no scrollbar.
  const cardBox = useFades()
  const partBox = useFades()
  const findingsBox = useFades()
  const refresh = () => setVersion((v) => v + 1)

  const active = loaded?.value.run?.state === 'queued' || loaded?.value.run?.state === 'running'
  // While the run goes on, it is read every 1.5 seconds (spec 5).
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

  const project = loaded?.value ?? null
  const items = useMemo(() => (project ? reviewItems(project) : []), [project])
  const card = useDraftCard(project?.draft?.entry.record)
  const shown = project?.draft?.entry.record ?? null
  const wide = useWide()
  const part: Section = wide && section === 'card' ? 'flags' : section
  const parts = wide ? SECTIONS.filter((s) => s.key !== 'card') : SECTIONS

  /** DPWH's answer as it was kept with the fetch, for the card's record buttons. */
  const fetchedRecord = async (id: string) => {
    try {
      const kept = await (await api.fetchedRecord(id)).text()
      return JSON.parse(kept) as Record<string, unknown>
    } catch (error) {
      if (error instanceof StaffError && error.status === 404) return null
      throw error
    }
  }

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

  const back = (
    <button type="button" className={`${page.secondary} ${styles.back}`} onClick={onBack}>
      ← Back
    </button>
  )
  if (!loaded || !project)
    return (
      <div className={styles.page}>
        <div className={styles.bar}>{back}</div>
        {problem ? (
          <p className={form.problem}>{problem}</p>
        ) : (
          <Skeleton label="Loading the project" shape="columns" />
        )}
      </div>
    )
  const p = project
  const run = p.run
  const draft = p.draft
  const canPublish = admin && p.state === 'draft' && draft !== null
  // The red flags come from fixed rules: only the AI's work is marked.
  const toMark = items.filter((i) => i.group !== 'record')
  /** A part's tab says how many it holds to check (a tick once all are), or how many red flags. */
  const badge = (group: Group) => {
    const inGroup = items.filter((i) => i.group === group)
    if (inGroup.length === 0) return null
    if (group === 'record')
      return (
        <span className={styles.tally} aria-label={`${inGroup.length} found`}>
          {inGroup.length}
        </span>
      )
    const open = inGroup.filter((i) => (p.reviews[i.key]?.status ?? 'new') === 'new').length
    return open > 0 ? (
      <span className={staff.count} aria-label={`${open} to check`}>
        {open}
      </span>
    ) : (
      <span className={styles.tick} aria-label="all checked">
        ✓
      </span>
    )
  }

  const sectionOf = (group: Group) => SECTIONS.find((s) => s.group === group)!
  const statusOf = (key: string) => p.reviews[key]?.status ?? 'new'
  const entries = SECTIONS.flatMap((s) =>
    toMark
      .filter((i) => i.group === s.group)
      .map((i) => ({ key: i.key, tab: s.name, title: i.title, status: statusOf(i.key) })),
  )
  /** Goes to something to mark: its tab, the finding, and for a document its page. */
  const goTo = (key: string) => {
    const item = items.find((i) => i.key === key)
    if (!item) return
    setSpot((was) => {
      const n = (was?.n ?? 0) + 1
      const at =
        item.document && item.page
          ? { doc: item.document, page: item.page, marks: item.marks }
          : null
      return { n, key, to: 'finding', page: at && { ...at, n, reveal: false } }
    })
    const target = sectionOf(item.group).key
    if (part !== target) onSection(target)
  }
  /** Brings a document's page into the viewer. */
  const showPage = (doc: DraftDocument['doc_type'], page: number, key: string | null) =>
    setSpot((was) => {
      const n = (was?.n ?? 0) + 1
      const marks = items.find((i) => i.key === key)?.marks
      return { n, key, to: 'page', page: { doc, page, marks, n, reveal: true } }
    })
  const reviewed = draft?.documents.filter((d) => d.status !== 'not_fetched') ?? []

  return (
    <div className={draft ? `${styles.page} ${styles.workspace}` : styles.page}>
      <div className={styles.bar}>
        {back}
        {draft && (
          <div className={`${staff.tabs} ${styles.tabs}`} role="tablist" aria-label="The draft">
            {parts.map((s) => (
              <button
                key={s.key}
                type="button"
                role="tab"
                aria-selected={part === s.key}
                onClick={() => {
                  setSpot(null)
                  if (part !== s.key) onSection(s.key)
                }}
              >
                {s.name}
                {s.group && badge(s.group)}
              </button>
            ))}
          </div>
        )}
        <div className={styles.barActions}>
          {run && (
            <button type="button" className={page.secondary} onClick={() => setSteps(true)}>
              View the Process
            </button>
          )}
        </div>
      </div>

      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      {active && !admin && <RunnerSeen running={loaded.runner} />}

      {!draft ? (
        <section className={styles.empty} aria-label="No draft yet">
          <Identity project={p} />
          <h3>
            {active
              ? run?.state === 'queued'
                ? 'Waiting its turn'
                : 'Being processed now'
              : run?.state === 'failed'
                ? 'The run failed'
                : 'Not processed yet'}
          </h3>
          <p>
            {active
              ? 'Its draft will be here when the run finishes.'
              : (run?.error ?? 'Press Process in the list to start it.')}
          </p>
          {run && (
            <button type="button" className={page.secondary} onClick={() => setSteps(true)}>
              View the Process
            </button>
          )}
        </section>
      ) : (
        shown && (
          <div className={styles.review}>
            {(wide || part === 'card') && (
              <div
                className={styles.cardColumn}
                role={wide ? undefined : 'tabpanel'}
                aria-label={wide ? undefined : 'Project Card'}
              >
                <section className={styles.card} aria-label="Draft card">
                  <div ref={cardBox} className={`${styles.cardBody} ${fade.fades}`}>
                    <div>{card && <CardBand band={shown.band} label={card.bandLabel} />}</div>
                    <CardEssentials
                      project={shown}
                      place={card?.place ?? ''}
                      siteCount={shown.sites.length}
                    />
                    <CardDetails
                      project={shown}
                      sites={card?.sites}
                      sourceRecord={admin ? fetchedRecord : undefined}
                    />
                    <CardDisclaimer />
                  </div>
                </section>
              </div>
            )}
            {part !== 'card' && (
              // Keyed by the part shown, so each fades in and starts at its top.
              <div
                key={part}
                ref={partBox}
                className={[
                  styles.part,
                  part === 'documents' && reviewed.length > 0 ? styles.withViewer : '',
                  fade.fades,
                ].join(' ')}
                role="tabpanel"
                aria-label={SECTIONS.find((s) => s.key === part)?.name}
              >
                <div className={styles.findings}>
                  <div ref={findingsBox} className={`${styles.findingsBody} ${fade.fades}`}>
                    <ReviewGroup
                      api={api}
                      project={p}
                      group={SECTIONS.find((s) => s.key === part)!.group!}
                      items={items}
                      spot={spot}
                      onShowPage={showPage}
                      onChanged={refresh}
                    />
                    {part === 'documents' && (
                      <Uploads
                        api={api}
                        admin={admin}
                        project={p}
                        documents={draft.documents}
                        reading={busy || active}
                        onRead={() => void act(() => api.run([p.contract_id]))}
                        onChanged={refresh}
                      />
                    )}
                  </div>
                </div>
                {part === 'documents' && reviewed.length > 0 && (
                  <DocumentViewer
                    api={api}
                    contractId={p.contract_id}
                    documents={reviewed}
                    at={spot?.page ?? null}
                  />
                )}
              </div>
            )}
            <div className={styles.dock}>
              {p.state === 'published' ? (
                <p className={styles.hint}>
                  This draft is on the public map.{' '}
                  <a href={`/map?project=${p.contract_id}`}>Open it</a>
                </p>
              ) : (
                <>
                  <MarkList entries={entries} onPick={goTo} />
                  {admin && (
                    <button
                      type="button"
                      className={styles.publish}
                      title="Only the AI’s findings you accept go to the project’s card."
                      disabled={busy || !canPublish}
                      onClick={() => void act(() => api.publishProject(p.contract_id))}
                    >
                      Publish to Map
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )
      )}

      {steps && (
        <StepsDrawer
          api={api}
          contractId={p.contract_id}
          runner={runner}
          onClose={() => setSteps(false)}
          onRunAgain={() => {
            setSteps(false)
            void act(() => api.run([p.contract_id]))
          }}
        />
      )}
    </div>
  )
}

/** Which project this is, before it has a draft: its ID and description. */
function Identity({ project: p }: { project: WorkingProject }) {
  return (
    <div className={styles.identity}>
      <p className={styles.id}>{p.contract_id}</p>
      <h2>{p.description ?? 'Description shown after its first run'}</h2>
    </div>
  )
}

/** One kind of thing to look at, in its card; the AI's items are each decided with one press. */
function ReviewGroup({
  api,
  project,
  group,
  items,
  spot,
  onShowPage,
  onChanged,
}: {
  api: StaffApi
  project: WorkingProject
  group: Group
  items: ReviewItem[]
  spot: Spot | null
  onShowPage: (doc: DraftDocument['doc_type'], page: number, key: string | null) => void
  onChanged: () => void
}) {
  const photos = project.draft?.entry.record.photo_review
  const all = project.draft?.documents ?? []
  const documents = all.filter((d) => d.status !== 'not_fetched')
  const { name, none } = GROUPS[group]
  const inGroup = items.filter((i) => i.group === group)
  const empty =
    group === 'documents'
      ? documents.length === 0
      : group === 'photos'
        ? !photos
        : inGroup.length === 0
  if (empty) {
    // With only documents to upload, the card that asks for them says enough.
    if (group === 'documents' && all.length > 0) return null
    return (
      <section className={styles.section} aria-label={name}>
        <p className={styles.quiet}>{none}</p>
      </section>
    )
  }
  const card = (item: ReviewItem) => (
    <ReviewCard
      key={item.key}
      api={api}
      contractId={project.contract_id}
      item={item}
      review={project.reviews[item.key]}
      spot={spot?.key === item.key ? spot : null}
      onShowPage={onShowPage}
      onSaved={onChanged}
    />
  )
  const fact = (item: ReviewItem) => (
    <li key={item.key} className={styles.item} data-status="rule">
      <div className={styles.itemHead}>
        <strong>{item.title}</strong>
      </div>
      <Evidence item={item} />
    </li>
  )
  const marks = group !== 'record'
  return (
    // The tab already says what this is, so the card has no heading of its own.
    <section className={styles.section} aria-label={name}>
      {group === 'photos' && photos && (
        <>
          <SitePhotos review={photos} />
          {inGroup.length === 0 && (
            <p className={styles.quiet}>The AI saw nothing wrong in these photos.</p>
          )}
        </>
      )}
      {group === 'documents' ? (
        documents.map((d) => (
          <DocumentBlock
            key={d.doc_type}
            document={d}
            onShow={() => onShowPage(d.doc_type, 1, null)}
          >
            {inGroup.filter((i) => i.document === d.doc_type).map(card)}
          </DocumentBlock>
        ))
      ) : (
        <ul className={styles.items}>{inGroup.map(marks ? card : fact)}</ul>
      )}
    </section>
  )
}

/** What a finding says, the passage it came from, and the fields it rests on. */
function Evidence({ item }: { item: ReviewItem }) {
  return (
    <>
      {item.detail && <p className={styles.detail}>{item.detail}</p>}
      {item.quote && <q className={styles.quote}>{item.quote}</q>}
      {item.evidence && item.evidence.length > 0 && (
        <dl className={styles.evidence} aria-label="What it rests on">
          {item.evidence.map((fact, k) => (
            <div key={k}>
              <dt>{fact.name}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

function ReviewCard({
  api,
  contractId,
  item,
  review,
  spot,
  onShowPage,
  onSaved,
}: {
  api: StaffApi
  contractId: string
  item: ReviewItem
  review: WorkingProject['reviews'][string] | undefined
  /** Set while this is the finding last gone to. */
  spot: Spot | null
  onShowPage: (doc: DraftDocument['doc_type'], page: number, key: string) => void
  onSaved: () => void
}) {
  const marked = review?.status ?? 'new'
  // The choice shows the moment it is pressed, for as long as the saved mark is still the one it
  // was pressed over; the page's copy catches up a moment later.
  const [picked, setPicked] = useState<{ status: ReviewStatus; over: ReviewStatus } | null>(null)
  const status = picked && picked.over === marked ? picked.status : marked
  const [problem, setProblem] = useState<string | null>(null)
  const save = async (next: ReviewStatus) => {
    setProblem(null)
    setPicked({ status: next, over: marked })
    try {
      await api.review(contractId, item.key, next)
      onSaved()
    } catch (error) {
      setPicked(null)
      setProblem(messageOf(error))
    }
  }
  // Gone to from the marked list: into view, and ready for the keyboard.
  const row = useRef<HTMLLIElement>(null)
  const arrived = spot?.to === 'finding' ? spot.n : null
  useEffect(() => {
    if (arrived === null) return
    row.current?.focus({ preventScroll: true })
    row.current?.scrollIntoView?.({ block: 'center' })
  }, [arrived])
  const { document: doc, page: at } = item
  const showPage = doc && at ? () => onShowPage(doc, at, item.key) : undefined
  return (
    <li
      ref={row}
      tabIndex={-1}
      className={styles.item}
      data-status={status}
      data-spot={spot !== null}
      data-opens={showPage !== undefined}
      // A press anywhere on a document's finding shows its page (its title does it by keyboard).
      onClick={(event) => {
        if (!(event.target as Element).closest('button, a')) showPage?.()
      }}
    >
      <div className={styles.itemHead}>
        {showPage ? (
          <button
            type="button"
            className={styles.opens}
            title={`Show page ${at}`}
            onClick={showPage}
          >
            {item.title}
          </button>
        ) : (
          <strong>{item.title}</strong>
        )}
        <span className={styles.badge} data-status={status}>
          {REVIEW_LABELS[status]}
        </span>
      </div>
      <Evidence item={item} />
      <div className={styles.decide} role="group" aria-label={`Check: ${item.title}`}>
        {CHOICES.map((choice) => (
          <button
            key={choice.status}
            type="button"
            className={styles.choice}
            data-choice={choice.status}
            aria-pressed={status === choice.status}
            title={choice.hint}
            // Pressing the chosen button again takes the check off.
            onClick={() => void save(status === choice.status ? 'new' : choice.status)}
          >
            <span aria-hidden="true">{choice.status === 'accepted' ? '✓' : '✕'}</span>
            {REVIEW_ACTIONS[choice.status]}
          </button>
        ))}
      </div>
      {review && status !== 'new' && (
        <p className={styles.meta}>
          {REVIEW_LABELS[status]} by {review.reviewed_by ?? 'a former watcher'} on{' '}
          {shortDate(review.reviewed_at.slice(0, 10))}
        </p>
      )}
      {problem && <p className={form.problem}>{problem}</p>}
    </li>
  )
}

/** One document the AI reviewed, with what it found there to confirm or reject. */
function DocumentBlock({
  document: d,
  onShow,
  children,
}: {
  document: DraftDocument
  onShow: () => void
  children: ReactNode[]
}) {
  return (
    <div className={styles.document}>
      <h4>
        <button type="button" className={styles.opens} title="Show this document" onClick={onShow}>
          {documentTitle(d.doc_type)}
        </button>
      </h4>
      {children.length > 0 ? (
        <ul className={styles.items}>{children}</ul>
      ) : (
        <p className={styles.quiet}>
          {d.status === 'read'
            ? `The AI saw nothing wrong in its ${d.pages === 1 ? 'page' : `${d.pages} pages`}.`
            : d.status === 'unreadable'
              ? `It couldn’t be read${d.reason ? `: ${d.reason}` : ''}.`
              : 'Not read yet.'}
        </p>
      )}
    </div>
  )
}

/** Documents GhostWatch does not fetch (a blocked site, a ZIP): the admin saves them and uploads them. */
function Uploads({
  api,
  admin,
  project,
  documents,
  reading,
  onRead,
  onChanged,
}: {
  api: StaffApi
  admin: boolean
  project: WorkingProject
  documents: DraftDocument[]
  /** The project is being processed (or asked to be). */
  reading: boolean
  onRead: () => void
  onChanged: () => void
}) {
  const blocked = documents.filter((d) => d.status === 'not_fetched')
  if (blocked.length === 0) return null
  return (
    <section className={styles.section} aria-label="Documents not fetched">
      <header className={styles.sectionHead}>
        <h3>Documents to Upload</h3>
        <p>
          These links are on a site that blocks automated requests, or are ZIP bundles, so
          GhostWatch does not fetch them. Open each in your browser, save the file, and upload it: a
          PDF, several PDFs, or the ZIP as it is (the PDFs inside are read as one document). Then
          have it read, which processes the project again.
        </p>
      </header>
      <ul className={styles.items}>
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
      {admin && blocked.some((d) => project.uploaded_documents.includes(d.doc_type)) && (
        <button type="button" className={styles.read} disabled={reading} onClick={onRead}>
          {reading ? 'Being Processed…' : 'Read the Uploaded Files'}
        </button>
      )}
    </section>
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
  const [files, setFiles] = useState<File[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const upload = async () => {
    if (files.length === 0) return
    setProblem(null)
    try {
      await api.uploadDocument(contractId, d.doc_type as DocType, files)
      onDone()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  return (
    <li className={styles.item} data-status="new">
      <div className={styles.itemHead}>
        <strong>{documentTitle(d.doc_type)}</strong>
        <DocumentLink href={d.url}>Open the Link</DocumentLink>
      </div>
      {uploaded && <p className={styles.meta}>Uploaded.</p>}
      {admin && (
        <div className={styles.upload}>
          <label htmlFor={id}>The saved PDFs or ZIP</label>
          <input
            id={id}
            type="file"
            accept="application/pdf,.pdf,application/zip,.zip"
            multiple
            onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
          />
          <button
            type="button"
            className={page.secondary}
            disabled={files.length === 0}
            onClick={() => void upload()}
          >
            Upload
          </button>
        </div>
      )}
      {problem && <p className={form.problem}>{problem}</p>}
    </li>
  )
}
