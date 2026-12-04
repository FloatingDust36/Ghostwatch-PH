import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import type { DocumentFinding } from '../api/documents'
import { Skeleton } from '../components/Skeleton'
import type { DocType, DraftDocument, ReviewStatus, StaffApi, WorkingProject } from '../api/staff'
import type { Project } from '../data'
import { documentName, RED_FLAG_LABELS } from '../format/redFlags'
import { shortDate } from '../format/timeline'
import { useRunner } from '../state/runner'
import page from '../components/Page.module.css'
import form from './ReportScreen.module.css'
import { RunnerSeen } from './AdminProjects'
import { CardDetails, SitePhotos } from './CardDetails'
import { CardBand, CardDisclaimer, CardEssentials } from './ProjectCard'
import { useDraftCard } from './useDraftCard'
import { messageOf, runnerSeen } from './projectWords'
import styles from './ProjectReview.module.css'
import { StepsDrawer } from './StepsDrawer'

/**
 * One project's page, where its draft is reviewed (A17): a bar with how much is marked and the
 * Publish button; on the left the draft's card, exactly as the map's card shows a project; on the
 * right a card each for the red flags, the documents (what the AI found in them, each beside its
 * page), DPWH's photos (the ones the AI reviewed) and the AI's review of the record,
 * each item Accepted or Dismissed with one press. How the project was processed is one press away
 * (the same steps drawer the list uses).
 */

const REVIEW_LABELS: Record<ReviewStatus, string> = {
  new: 'Not marked yet',
  accepted: 'Accepted',
  dismissed: 'Dismissed',
}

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
}

const GROUPS: { key: Group; name: string }[] = [
  { key: 'record', name: 'Red flags in the record' },
  { key: 'documents', name: 'Documents' },
  { key: 'photos', name: 'Photos' },
  { key: 'ai', name: 'AI review of the record' },
]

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

/** The draft's record as the public card would have it now: the AI's findings on the record and
 * in the photos only once accepted (as publishing does). */
function asPublished(project: WorkingProject): Project | null {
  const record = project.draft?.entry.record
  if (!record) return null
  const held = (key: string) => project.reviews[key]?.status === 'accepted'
  return {
    ...record,
    photo_review: record.photo_review && {
      ...record.photo_review,
      findings: record.photo_review.findings.filter((f) => held(f.key)),
    },
    ai_review: record.ai_review?.filter((f) => held(f.key)),
  }
}

/** The documents as the public card would show them now: only the findings accepted. */
function documentsAsPublished(project: WorkingProject): DocumentFinding[] {
  return (project.draft?.documents ?? [])
    .map(asFinding)
    .filter((d): d is DocumentFinding => d !== null)
    .map((d) => ({
      ...d,
      red_flags: d.red_flags.filter((f) => project.reviews[f.key]?.status === 'accepted'),
    }))
}

/** One project: its draft to review, and Publish. */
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
  const [steps, setSteps] = useState(false)
  const runner = useRunner(api, admin)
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
  const shown = useMemo(() => (project ? asPublished(project) : null), [project])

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
  if (!loaded || !project) return <Skeleton label="Loading the project" shape="columns" />
  const p = project
  const run = p.run
  const draft = p.draft
  const canPublish = admin && p.state === 'draft' && draft !== null
  // The red flags come from fixed rules: only the AI's work is marked.
  const toMark = items.filter((i) => i.group !== 'record')
  const marked = toMark.filter((i) => (p.reviews[i.key]?.status ?? 'new') !== 'new').length
  const left = toMark.length - marked

  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <button type="button" className={page.secondary} onClick={onBack}>
          ← Back
        </button>
        <div className={styles.barActions}>
          {run && (
            <button type="button" className={page.secondary} onClick={() => setSteps(true)}>
              View the Process
            </button>
          )}
          {admin && (
            <button
              type="button"
              className={page.secondary}
              disabled={busy || active}
              onClick={() => void act(() => api.run([p.contract_id]))}
            >
              {run ? 'Run Again' : 'Run'}
            </button>
          )}
        </div>
      </div>

      {draft && (
        <header className={styles.hero}>
          {p.state === 'published' ? (
            <p className={styles.hint}>
              This draft is on the public map. <a href={`/map?project=${p.contract_id}`}>Open it</a>
            </p>
          ) : (
            <div className={styles.ready} data-done={left === 0}>
              <div className={styles.meter}>
                <p>
                  {toMark.length === 0 ? (
                    <strong>Nothing to mark</strong>
                  ) : (
                    <>
                      <strong>
                        {marked} of {toMark.length}
                      </strong>{' '}
                      marked
                    </>
                  )}
                </p>
                <div className={styles.track} aria-hidden="true">
                  <span
                    style={{ width: `${toMark.length ? (marked / toMark.length) * 100 : 100}%` }}
                  />
                </div>
                <p className={styles.hint}>
                  {left === 0
                    ? 'Everything is marked: it is ready to publish.'
                    : `${left} not marked yet. The AI’s findings go to the map only once accepted.`}
                </p>
              </div>
              {admin && (
                <button
                  type="button"
                  className={styles.publish}
                  disabled={busy || !canPublish}
                  onClick={() => void act(() => api.publishProject(p.contract_id))}
                >
                  Publish to Map
                </button>
              )}
            </div>
          )}
        </header>
      )}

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
          <div className={styles.body}>
            <section className={styles.card} aria-label="Draft card">
              <div>{card && <CardBand band={shown.band} label={card.bandLabel} />}</div>
              <CardEssentials
                project={shown}
                place={card?.place ?? ''}
                siteCount={shown.sites.length}
              />
              <CardDetails
                project={shown}
                sites={card?.sites}
                draftFindings={documentsAsPublished(p)}
              />
              <CardDisclaimer />
            </section>
            <div className={styles.main}>
              <ReviewList api={api} project={p} items={items} onChanged={refresh} />
              <Uploads
                api={api}
                admin={admin}
                project={p}
                documents={draft.documents}
                onChanged={refresh}
              />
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

/** What to mark, a card for each kind, each item decided with one press. */
function ReviewList({
  api,
  project,
  items,
  onChanged,
}: {
  api: StaffApi
  project: WorkingProject
  items: ReviewItem[]
  onChanged: () => void
}) {
  const photos = project.draft?.entry.record.photo_review
  const documents = (project.draft?.documents ?? []).filter((d) => d.status !== 'not_fetched')
  if (items.length === 0 && documents.length === 0 && !photos)
    return (
      <section className={styles.section} aria-label="Nothing to mark">
        <p className={styles.quiet}>No red flags, findings or checks to mark.</p>
      </section>
    )
  return GROUPS.map((group) => {
    const inGroup = items.filter((i) => i.group === group.key)
    const empty =
      group.key === 'documents'
        ? documents.length === 0
        : group.key === 'photos'
          ? !photos
          : inGroup.length === 0
    if (empty) return null
    const card = (item: ReviewItem) => (
      <ReviewCard
        key={item.key}
        api={api}
        contractId={project.contract_id}
        item={item}
        review={project.reviews[item.key]}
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
    const marks = group.key !== 'record'
    const done = inGroup.filter((i) => (project.reviews[i.key]?.status ?? 'new') !== 'new').length
    return (
      <section key={group.key} className={styles.section} aria-label={group.name}>
        <header className={styles.cardHead}>
          <h3>{group.name}</h3>
          {marks && inGroup.length > 0 && (
            <span data-done={done === inGroup.length}>
              {done === inGroup.length ? 'All marked' : `${done} of ${inGroup.length} marked`}
            </span>
          )}
        </header>
        {group.key === 'photos' && photos && (
          <>
            <SitePhotos review={photos} />
            {inGroup.length === 0 && (
              <p className={styles.quiet}>The AI saw nothing wrong in these photos.</p>
            )}
          </>
        )}
        {group.key === 'documents' ? (
          documents.map((d) => (
            <DocumentBlock key={d.doc_type} document={d}>
              {inGroup.filter((i) => i.document === d.doc_type).map(card)}
            </DocumentBlock>
          ))
        ) : (
          <ul className={styles.items}>{inGroup.map(marks ? card : fact)}</ul>
        )}
      </section>
    )
  })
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
  onSaved,
}: {
  api: StaffApi
  contractId: string
  item: ReviewItem
  review: WorkingProject['reviews'][string] | undefined
  onSaved: () => void
}) {
  const id = useId()
  const marked = review?.status ?? 'new'
  // The choice shows the moment it is pressed, for as long as the saved mark is still the one it
  // was pressed over; the page's copy catches up a moment later.
  const [picked, setPicked] = useState<{ status: ReviewStatus; over: ReviewStatus } | null>(null)
  const status = picked && picked.over === marked ? picked.status : marked
  const saved = review?.note ?? ''
  const [note, setNote] = useState(saved)
  const [noteOpen, setNoteOpen] = useState(saved !== '')
  const [problem, setProblem] = useState<string | null>(null)
  const save = async (next: ReviewStatus, text: string) => {
    setProblem(null)
    setPicked({ status: next, over: marked })
    try {
      await api.review(contractId, item.key, next, text)
      onSaved()
    } catch (error) {
      setPicked(null)
      setProblem(messageOf(error))
    }
  }
  return (
    <li className={styles.item} data-status={status}>
      <div className={styles.itemHead}>
        <strong>{item.title}</strong>
        <span className={styles.badge} data-status={status}>
          {REVIEW_LABELS[status]}
        </span>
      </div>
      <Evidence item={item} />
      {item.document && item.page && (
        <DocumentPage api={api} contractId={contractId} docType={item.document} page={item.page} />
      )}
      <div className={styles.decide} role="group" aria-label={`Mark: ${item.title}`}>
        {CHOICES.map((choice) => (
          <button
            key={choice.status}
            type="button"
            className={styles.choice}
            data-choice={choice.status}
            aria-pressed={status === choice.status}
            title={choice.hint}
            // Pressing the marked choice again takes the mark off.
            onClick={() => void save(status === choice.status ? 'new' : choice.status, note)}
          >
            {REVIEW_LABELS[choice.status]}
          </button>
        ))}
        <button
          type="button"
          className={styles.noteLink}
          aria-expanded={noteOpen}
          aria-controls={`${id}-note`}
          onClick={() => setNoteOpen((open) => !open)}
        >
          {saved ? 'Note' : 'Add a note'}
        </button>
      </div>
      {noteOpen && (
        <textarea
          id={`${id}-note`}
          className={styles.note}
          rows={2}
          value={note}
          maxLength={1000}
          placeholder="A note for the next person who looks (saved when you click away)"
          aria-label={`Note on ${item.title}`}
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => note !== saved && void save(status, note)}
        />
      )}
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

/** One document the AI reviewed, with what it found there to accept or dismiss. */
function DocumentBlock({
  document: d,
  children,
}: {
  document: DraftDocument
  children: ReactNode[]
}) {
  const name = documentName(d.doc_type)
  return (
    <div className={styles.document}>
      <div className={styles.documentHead}>
        <h4>{name[0].toUpperCase() + name.slice(1)}</h4>
        <a href={d.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Open the document
        </a>
      </div>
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

/** The page a finding rests on, from the same file the review read. */
function DocumentPage({
  api,
  contractId,
  docType,
  page,
}: {
  api: StaffApi
  contractId: string
  docType: DraftDocument['doc_type']
  page: number
}) {
  const [shown, setShown] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [large, setLarge] = useState(false)
  useEffect(() => {
    let live = true
    let url = ''
    api
      .documentPage(contractId, docType as DocType, page - 1)
      .then((blob) => {
        if (!live) return
        url = URL.createObjectURL(blob)
        setShown(url)
      })
      .catch((error: unknown) => live && setProblem(messageOf(error)))
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [api, contractId, docType, page])
  if (problem) return <p className={styles.quiet}>{problem}</p>
  if (!shown) return <p className={styles.quiet}>Loading page {page}…</p>
  return (
    <button
      type="button"
      className={styles.sheet}
      data-large={large}
      aria-pressed={large}
      title={large ? 'Make the page smaller' : 'Make the page larger'}
      onClick={() => setLarge((now) => !now)}
    >
      <img src={shown} alt={`Page ${page} of the ${documentName(docType)}`} />
    </button>
  )
}

/** Documents on a site that blocks automated requests: the admin saves the PDF and uploads it. */
function Uploads({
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
  const blocked = documents.filter((d) => d.status === 'not_fetched')
  if (blocked.length === 0) return null
  return (
    <section className={styles.section} aria-label="Documents not fetched">
      <header className={styles.sectionHead}>
        <h3>Documents to upload</h3>
        <p>
          These links are on a site that blocks automated requests, so GhostWatch never fetches
          them. Open each in your browser, save the PDF, and upload it; then run again.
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
    <li className={styles.item} data-status="new">
      <div className={styles.itemHead}>
        <strong>{name[0].toUpperCase() + name.slice(1)}</strong>
        <a href={d.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Open the link
        </a>
      </div>
      {uploaded && <p className={styles.meta}>Uploaded: run again to read it.</p>}
      {admin && (
        <div className={styles.upload}>
          <label htmlFor={id}>The saved PDF</label>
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
      {problem && <p className={form.problem}>{problem}</p>}
    </li>
  )
}
