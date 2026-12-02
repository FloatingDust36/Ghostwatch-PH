import { useEffect, useId, useMemo, useState } from 'react'
import type { DocumentFinding } from '../api/documents'
import { Skeleton } from '../components/Skeleton'
import type {
  DocType,
  DraftDocument,
  FactVerdict,
  ReviewStatus,
  StaffApi,
  WorkingProject,
} from '../api/staff'
import { explainDocumentFlag } from '../format/documentFlags'
import { FACT_LABELS } from '../format/facts'
import { contractorName, pesoShort, statusText } from '../format/record'
import { documentName, RED_FLAG_LABELS } from '../format/redFlags'
import { shortDate } from '../format/timeline'
import { useRunner } from '../state/runner'
import page from '../components/Page.module.css'
import form from './ReportScreen.module.css'
import { RunnerSeen } from './AdminProjects'
import { CardDetails } from './CardDetails'
import { COMPARISON_LABELS, messageOf, runnerSeen, STATE_LABELS } from './projectWords'
import styles from './ProjectReview.module.css'
import { StepsDrawer } from './StepsDrawer'

/**
 * One project's page, where its draft is reviewed (A17): a header with how much is marked and the
 * Publish button, then what to mark (red flags, document findings, the satellite check, the AI's
 * review), each decided with one press, then the facts the AI read to check against their passages,
 * and beside it the card as the map will show it. How the project was processed is one press away
 * (the same steps drawer the list uses), not part of the page.
 */

const BANDS = ['Nothing unusual', 'Worth a closer look']
const SATELLITE_WORDS = {
  visible: 'A change is visible',
  not_visible: 'No change visible',
  unclear: 'Can’t tell',
} as const

const REVIEW_LABELS: Record<ReviewStatus, string> = {
  new: 'Not marked yet',
  reviewed: 'Reviewed',
  dismissed: 'Dismissed',
  escalated: 'Escalated',
}

/** What each choice means, shown as the button's hint. */
const CHOICES: { status: Exclude<ReviewStatus, 'new'>; hint: string }[] = [
  { status: 'reviewed', hint: 'I looked and it holds up.' },
  { status: 'escalated', hint: 'It holds up and needs a closer look by someone else.' },
  { status: 'dismissed', hint: 'It does not hold up.' },
]

type Group = 'record' | 'documents' | 'satellite' | 'ai'
interface ReviewItem {
  key: string
  group: Group
  title: string
  detail: string
}

const GROUPS: { key: Group; name: string }[] = [
  { key: 'record', name: 'Red flags in the record' },
  { key: 'documents', name: 'Findings in the documents' },
  { key: 'satellite', name: 'Satellite check' },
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
        return {
          key: `${d.doc_type}:${f.code}:${k}`,
          group: 'documents' as const,
          title: text.title,
          detail: text.detail,
        }
      }),
    ),
    // The satellite check: public only once marked reviewed or escalated (ADR 0051).
    ...(record.satellite
      ? [
          {
            key: record.satellite.key,
            group: 'satellite' as const,
            title: SATELLITE_WORDS[record.satellite.change],
            detail: `${record.satellite.what} · pictures from ${record.satellite.before.date} and ${record.satellite.after.date}`,
          },
        ]
      : []),
    // The AI's review of the whole record: public only once marked reviewed or escalated.
    ...(record.ai_review ?? []).map((f) => ({
      key: f.key,
      group: 'ai' as const,
      title: f.title,
      detail: `${f.why} · ${f.fields.map((x) => `${x.path} = ${x.value}`).join(' · ')}`,
    })),
  ]
}

/** One project: its draft to review, the facts to check, and Publish. */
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
  const marked = items.filter((i) => (p.reviews[i.key]?.status ?? 'new') !== 'new').length
  const left = items.length - marked

  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <button type="button" className={page.secondary} onClick={onBack}>
          ← All projects
        </button>
        <div className={styles.barActions}>
          {run && (
            <button type="button" className={page.secondary} onClick={() => setSteps(true)}>
              How it was processed
            </button>
          )}
          {admin && (
            <button
              type="button"
              className={page.secondary}
              disabled={busy || active}
              onClick={() => void act(() => api.run([p.contract_id]))}
            >
              {run ? 'Run again' : 'Run'}
            </button>
          )}
        </div>
      </div>

      <header className={styles.hero}>
        <p className={styles.kicker}>
          <span className={styles.id}>{p.contract_id}</span>
          <span className={styles.chip} data-kind={p.comparison}>
            {COMPARISON_LABELS[p.comparison]}
          </span>
          <span className={styles.chip} data-state={p.state}>
            {STATE_LABELS[p.state]}
          </span>
          {p.published_at && (
            <span className={styles.when}>published {shortDate(p.published_at.slice(0, 10))}</span>
          )}
        </p>
        <h2>{p.description ?? 'Description shown after its first run'}</h2>

        {draft && p.state !== 'published' && (
          <div className={styles.ready} data-done={left === 0}>
            <div className={styles.meter}>
              <p>
                {items.length === 0 ? (
                  <strong>Nothing to mark</strong>
                ) : (
                  <>
                    <strong>
                      {marked} of {items.length}
                    </strong>{' '}
                    marked
                  </>
                )}
              </p>
              <div className={styles.track} aria-hidden="true">
                <span style={{ width: `${items.length ? (marked / items.length) * 100 : 100}%` }} />
              </div>
              <p className={styles.hint}>
                {left === 0
                  ? 'Everything is marked: it is ready to publish.'
                  : `${left} not marked yet. Publishing now leaves unmarked AI findings and the satellite check off the map.`}
              </p>
            </div>
            {admin && (
              <button
                type="button"
                className={styles.publish}
                disabled={busy || !canPublish}
                onClick={() => void act(() => api.publishProject(p.contract_id))}
              >
                Publish to the map
              </button>
            )}
          </div>
        )}
        {p.state === 'published' && (
          <p className={styles.hint}>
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

      {!draft ? (
        <section className={styles.empty} aria-label="No draft yet">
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
              See the steps
            </button>
          )}
        </section>
      ) : (
        <div className={styles.body}>
          <div className={styles.main}>
            <ReviewList api={api} project={p} items={items} onChanged={refresh} />
            <Facts api={api} project={p} documents={draft.documents} onChanged={refresh} />
            <Uploads
              api={api}
              admin={admin}
              project={p}
              documents={draft.documents}
              onChanged={refresh}
            />
          </div>
          <section className={styles.card} aria-label="Draft card">
            <h3>The card as the map will show it</h3>
            <p className={styles.band} data-band={draft.entry.record.band}>
              {BANDS[draft.entry.record.band]}
            </p>
            <dl className={styles.facts}>
              <div>
                <dt>Contractor</dt>
                <dd>{contractorName(draft.entry.record.contractor_raw)}</dd>
              </div>
              <div>
                <dt>Contract amount</dt>
                <dd>{pesoShort(draft.entry.record.award_amount)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{statusText(draft.entry.record.status, draft.entry.record.progress)}</dd>
              </div>
            </dl>
            <CardDetails
              project={draft.entry.record}
              draftFindings={draft.documents
                .map(asFinding)
                .filter((d): d is DocumentFinding => d !== null)}
            />
          </section>
        </div>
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

/** What to mark, in groups, each item decided with one press. */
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
  return (
    <section className={styles.section} aria-label="Review the red flags">
      <header className={styles.sectionHead}>
        <h3>To review</h3>
        <p>
          Reviewed and Escalated mean it holds up; Dismissed means it does not. The AI’s findings
          and the satellite check reach the public card only when they hold up.
        </p>
      </header>
      {items.length === 0 ? (
        <p className={styles.quiet}>No red flags, findings or checks to mark.</p>
      ) : (
        GROUPS.map((group) => {
          const inGroup = items.filter((i) => i.group === group.key)
          if (inGroup.length === 0) return null
          const done = inGroup.filter(
            (i) => (project.reviews[i.key]?.status ?? 'new') !== 'new',
          ).length
          return (
            <div key={group.key} className={styles.group}>
              <h4>
                {group.name}
                <span data-done={done === inGroup.length}>
                  {done === inGroup.length ? 'All marked' : `${done} of ${inGroup.length} marked`}
                </span>
              </h4>
              <ul className={styles.items}>
                {inGroup.map((item) => (
                  <ReviewCard
                    key={item.key}
                    api={api}
                    contractId={project.contract_id}
                    item={item}
                    review={project.reviews[item.key]}
                    onSaved={onChanged}
                  />
                ))}
              </ul>
            </div>
          )
        })
      )}
    </section>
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
      {item.detail && <p className={styles.detail}>{item.detail}</p>}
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

/** The facts the AI read from the documents, each to check against the passage it came from. */
function Facts({
  api,
  project,
  documents,
  onChanged,
}: {
  api: StaffApi
  project: WorkingProject
  documents: DraftDocument[]
  onChanged: () => void
}) {
  const read = documents.filter((d) => d.status === 'read' && Object.keys(d.facts ?? {}).length)
  if (read.length === 0) return null
  return (
    <section className={styles.section} aria-label="Check the facts">
      <header className={styles.sectionHead}>
        <h3>Facts the AI read</h3>
        <p>
          Each comes with the passage it was read from. Mark it right when the document says it.
        </p>
      </header>
      {read.map((d) => (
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
  const facts = Object.entries(d.facts ?? {})
  const checked = facts.filter(([fact]) => checks[`${d.doc_type}:${fact}`]).length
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
    <details className={styles.factGroup} open={checked < facts.length && facts.length <= 4}>
      <summary>
        <span>{name[0].toUpperCase() + name.slice(1)}</span>
        <span className={styles.factCount} data-done={checked === facts.length}>
          {checked} of {facts.length} checked
        </span>
      </summary>
      <a href={d.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
        Open the document
      </a>
      <ul className={styles.factList} aria-label={`Facts from the ${name}`}>
        {facts.map(([fact, got]) => {
          const verdict = checks[`${d.doc_type}:${fact}`]
          const label = FACT_LABELS[fact] ?? fact
          return (
            <li key={fact} data-verdict={verdict ?? 'unchecked'}>
              <div>
                <p>
                  <strong>{label}</strong>
                  <span>{String(got.value)}</span>
                </p>
                <q>{got.quote}</q>
              </div>
              <span className={styles.verdicts}>
                <button
                  type="button"
                  className={styles.choice}
                  data-choice="reviewed"
                  aria-pressed={verdict === 'right'}
                  aria-label={`${label} is right`}
                  onClick={() => void mark(fact, 'right')}
                >
                  Right
                </button>
                <button
                  type="button"
                  className={styles.choice}
                  data-choice="dismissed"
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
      {problem && <p className={form.problem}>{problem}</p>}
    </details>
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
