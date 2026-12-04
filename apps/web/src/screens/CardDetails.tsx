import { AnimatePresence, motion } from 'motion/react'
import { useId, useState, type ReactNode } from 'react'
import { loadPublicData, type AiFinding, type Project, type PhotoReview } from '../data'
import { contractorName, NOT_RECORDED, pesoExact } from '../format/record'
import { documentName, explainRedFlags } from '../format/redFlags'
import { gapHeight, gapText, shortDate, timeline } from '../format/timeline'
import styles from './CardDetails.module.css'
import page from '../components/Page.module.css'
import type { DocumentFinding } from '../api/documents'
import { useDocumentFindings } from '../state/documentFindings'
import { DocumentCheck } from './DocumentCheck'
import { Busy } from '../components/Busy'

const reveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1, transition: { duration: 0.5, ease: [0.2, 0.9, 0.3, 1] } },
  exit: { height: 0, opacity: 0, transition: { duration: 0.25 } },
} as const

/** A row that opens to show more, and closes again (progressive disclosure). */
/** DPWH's photos, each numbered, with its stage and date. `only` shows those numbers alone. */
export function SitePhotos({ review, only }: { review: PhotoReview; only?: Set<number> }) {
  return (
    <div className={styles.pictures}>
      {review.photos.map((photo, k) =>
        only && !only.has(k + 1) ? null : (
          <figure key={photo.url}>
            <img
              src={photo.url}
              alt={`Photo ${k + 1}: ${photo.purpose || 'site'}, ${photo.captured_at.slice(0, 10)}`}
              loading="lazy"
            />
            <figcaption>
              {k + 1} · {photo.purpose || 'photo'}
              {photo.captured_at && ` · ${shortDate(photo.captured_at.slice(0, 10))}`}
            </figcaption>
          </figure>
        ),
      )}
    </div>
  )
}

/** What the AI found in DPWH's photos, as an administrator accepted it, with those photos. */
function PhotoFindings({ review }: { review: PhotoReview }) {
  return (
    <div className={styles.aiReview}>
      <p className={styles.quiet}>
        An AI looked at DPWH’s own photos of the project; a watcher accepted each of these. They
        warrant a closer look; they are not findings of wrongdoing.
      </p>
      <SitePhotos review={review} only={new Set(review.findings.flatMap((f) => f.photos))} />
      <ul>
        {review.findings.map((f) => (
          <li key={f.key}>
            <strong>{f.title}</strong>
            <span>{f.why}</span>
            <span className={styles.quiet}>
              {f.photos.length === 1 ? 'Photo' : 'Photos'} {f.photos.join(', ')}
            </span>
          </li>
        ))}
      </ul>
      <p className={styles.quiet}>Photos: DPWH Transparency Portal.</p>
    </div>
  )
}

/** What the AI's review of the whole record found, each with the fields it rests on, as an
 * administrator checked it (ADR 0051). */
function AiReview({ findings }: { findings: AiFinding[] }) {
  return (
    <div className={styles.aiReview}>
      <p className={styles.quiet}>
        An AI read the project’s whole record; a watcher checked each of these before it was
        published. They warrant a closer look; they are not findings of wrongdoing.
      </p>
      <ul>
        {findings.map((f) => (
          <li key={f.key}>
            <strong>{f.title}</strong>
            <span>{f.why}</span>
            <span className={styles.aiFields}>
              {f.fields.map((x) => (
                <code key={x.path}>
                  {x.path}: {x.value}
                </code>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Disclosure({
  label,
  count,
  primary = false,
  children,
}: {
  label: string
  count?: number
  primary?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <section className={primary ? styles.primarySection : styles.section}>
      <button
        type="button"
        className={primary ? styles.primary : styles.row}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{label}</span>
        {count !== undefined && <span className={styles.count}>{count}</span>}
        <svg className={styles.chevron} viewBox="0 0 16 16" aria-hidden>
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={id} className={styles.panel} {...reveal}>
            <div className={styles.inner}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

function RedFlags({ project }: { project: Project }) {
  return (
    <ul className={styles.redFlags}>
      {explainRedFlags(project).map((text, k) => {
        return (
          <motion.li
            key={text.title}
            className={styles.redFlag}
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              transition: { type: 'spring', stiffness: 320, damping: 22, delay: 0.12 + k * 0.08 },
            }}
          >
            <strong>{text.title}</strong>
            <span>{text.detail}</span>
          </motion.li>
        )
      })}
    </ul>
  )
}

/** "Pampanga 1st DEO, Region III" or "Flood Control Management Cluster, DPWH Central Office". */
function handledBy(project: Project): string {
  if (!project.office && !project.office_region) return NOT_RECORDED
  const region =
    project.office_region === 'Central Office' ? 'DPWH Central Office' : project.office_region
  return [project.office, region].filter(Boolean).join(', ')
}

/** One of the project's sites, as the card lists it. */
export interface SiteItem {
  /** The site's row in the sites table. */
  row: number
  place: string
  /** What is built there: its components' types of work. */
  work: string
  onMap: boolean
}

function Sites({
  sites,
  current,
  onShowSite,
}: {
  sites: SiteItem[]
  current: number | null
  onShowSite: (row: number) => void
}) {
  return (
    <ul className={styles.sites}>
      {sites.map((site) => (
        <li key={site.row} data-current={site.row === current}>
          {site.onMap ? (
            <button type="button" onClick={() => onShowSite(site.row)}>
              <strong>{site.place}</strong>
              <span>{site.work}</span>
            </button>
          ) : (
            <span>
              <strong>{site.place}</strong>
              <span>{site.work}</span>
              <small>Not pinned on the map</small>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function FullRecord({ project }: { project: Project }) {
  const ratio =
    project.award_amount != null && project.abc ? project.award_amount / project.abc : null
  const rows: [string, string][] = [
    ['Approved budget ceiling (ABC)', pesoExact(project.abc)],
    ['Contract amount', pesoExact(project.award_amount)],
    ['Contract amount vs ceiling', ratio === null ? NOT_RECORDED : `${(ratio * 100).toFixed(1)}%`],
    ['Budget', pesoExact(project.budget)],
    ['Progress', project.progress == null ? NOT_RECORDED : `${Math.round(project.progress)}%`],
    ['Handled by', handledBy(project)],
    ['Program', project.program_name ?? NOT_RECORDED],
    ['Source of funds', project.source_of_funds ?? NOT_RECORDED],
    ['Year', String(project.infra_year)],
    ['Category in the record', project.category || NOT_RECORDED],
    // On record elsewhere: what DPWH's own transparency site holds about it.
    ['Site photos on DPWH’s site', project.has_images ? String(project.total_images) : 'None'],
    // Only DPWH's live API returns this count, so it shows once a record fetched from there has it.
    ...(project.report_count == null
      ? []
      : [['Citizen reports on DPWH’s site', String(project.report_count)] as [string, string]]),
  ]
  return (
    <dl className={styles.record}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd data-missing={value === NOT_RECORDED}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Timeline({ project }: { project: Project }) {
  return (
    <ol className={styles.timeline}>
      {timeline(project).map((event) => (
        <li key={event.label} data-missing={!event.date}>
          {event.gapDays !== null && (
            <span className={styles.gap} style={{ height: gapHeight(event.gapDays) }}>
              {gapText(event.gapDays)}
            </span>
          )}
          <span className={styles.event}>
            <i aria-hidden />
            <strong>{event.label}</strong>
            <span>{event.date ? shortDate(event.date) : NOT_RECORDED}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

function Bidders({ project }: { project: Project }) {
  const bidders = [...project.bidders].sort((a, b) => Number(b.is_winner) - Number(a.is_winner))
  if (bidders.length === 0) return <p className={styles.empty}>No bidders are recorded.</p>
  return (
    <ul className={styles.bidders}>
      {bidders.map((bidder) => (
        <li key={`${bidder.pcab_id}-${bidder.bidder_name}`}>
          <span>
            <strong>{contractorName(bidder.bidder_name)}</strong>
            {bidder.pcab_id && <small>License {bidder.pcab_id}</small>}
          </span>
          {bidder.is_winner && <span className={styles.winner}>Won</span>}
        </li>
      ))}
    </ul>
  )
}

const DOCUMENTS = [
  'contract_agreement',
  'notice_of_award',
  'notice_to_proceed',
  'advertisement',
] as const

function Documents({ project }: { project: Project }) {
  return (
    <ul className={styles.documents}>
      {DOCUMENTS.map((doc) => {
        const url = project[`${doc}_url`]
        const name = documentName(doc)
        const label = name[0].toUpperCase() + name.slice(1)
        return (
          <li key={doc}>
            {!url ? (
              <span data-missing>
                {label} <small>{NOT_RECORDED}</small>
              </span>
            ) : (
              <a href={url} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Loads a project's record exactly as its source holds it (null: not kept). */
export type SourceRecordLoader = (contractId: string) => Promise<Record<string, unknown> | null>

const loadSourceRecord: SourceRecordLoader = async (contractId) =>
  (await loadPublicData()).sourceRecord(contractId)

/** Where a record came from, named exactly: the copy it was read from, or DPWH's API itself. */
function sourceName(source: string): string {
  if (source.startsWith('huggingface.co/datasets/bettergovph/dpwh-transparency-data')) {
    return 'BetterGov’s copy of DPWH’s transparency data (Hugging Face)'
  }
  if (source.startsWith('api.transparency.dpwh.gov.ph')) {
    return 'DPWH’s transparency API (api.transparency.dpwh.gov.ph)'
  }
  return source
}

type Received =
  | { state: 'idle' | 'loading' | 'missing' | 'failed' }
  | { state: 'ready'; record: Record<string, unknown> }

/**
 * Sources: where the record came from, when it was retrieved, and the record exactly as it was
 * received (untouched: the source's own names and values), to read or download.
 */
function Sources({
  project,
  sourceRecord,
}: {
  project: Project
  sourceRecord: SourceRecordLoader
}) {
  const [shown, setShown] = useState(false)
  const [received, setReceived] = useState<Received>({ state: 'idle' })
  const id = useId()
  // A project published from the admin screen keeps DPWH's API answer with the fetch (ADR 0038);
  // the published files' copy would be an older record.
  const kept = !project.source.startsWith('api.transparency.dpwh.gov.ph')

  const load = async (): Promise<Record<string, unknown> | null> => {
    if (received.state === 'ready') return received.record
    setReceived({ state: 'loading' })
    try {
      const record = await sourceRecord(project.contract_id)
      setReceived(record ? { state: 'ready', record } : { state: 'missing' })
      return record
    } catch {
      setReceived({ state: 'failed' })
      return null
    }
  }
  const download = async () => {
    const record = await load()
    if (!record) return
    const json = JSON.stringify(record, null, 2)
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${project.contract_id}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className={styles.provenance}>
      <dl className={styles.record}>
        <div>
          <dt>Source</dt>
          <dd>{sourceName(project.source)}</dd>
        </div>
        <div>
          <dt>Retrieved</dt>
          <dd>{shortDate(project.retrieved_at.slice(0, 10))}</dd>
        </div>
      </dl>
      {kept && (
        <div className={styles.provenanceActions}>
          <button
            type="button"
            className={`${page.secondary} ${styles.compact}`}
            aria-expanded={shown}
            aria-controls={id}
            onClick={() => {
              if (!shown) void load()
              setShown((s) => !s)
            }}
          >
            {shown ? 'Hide the record as received' : 'See the record as received'}
          </button>
          <button
            type="button"
            className={`${page.secondary} ${styles.compact}`}
            onClick={() => void download()}
          >
            Download it (JSON)
          </button>
        </div>
      )}
      {received.state === 'failed' && (
        <p className={styles.empty} role="alert">
          The record couldn’t load. Try again in a moment.
        </p>
      )}
      {received.state === 'missing' && (
        <p className={styles.empty}>The record as received isn’t available for this project.</p>
      )}
      {shown && received.state === 'loading' && (
        <p className={styles.empty} role="status">
          <Busy>Loading the record…</Busy>
        </p>
      )}
      {shown && received.state === 'ready' && (
        <pre id={id} className={styles.raw} tabIndex={0} aria-label="The record as received">
          {JSON.stringify(received.record, null, 2)}
        </pre>
      )}
    </div>
  )
}

/** The card's full record, opened a section at a time. */
export function CardDetails({
  project,
  sites = [],
  currentSite = null,
  onShowSite = () => {},
  draftFindings,
  sourceRecord = loadSourceRecord,
}: {
  project: Project
  /** The project's sites; listed when there is more than one. */
  sites?: SiteItem[]
  currentSite?: number | null
  onShowSite?: (row: number) => void
  /** A draft's document findings (the admin screen), instead of the published ones. */
  draftFindings?: DocumentFinding[]
  /** Where the record as received comes from (the published files; tests give their own). */
  sourceRecord?: SourceRecordLoader
}) {
  const redFlags = explainRedFlags(project).length
  const documents = DOCUMENTS.filter((doc) => project[`${doc}_url`]).length
  const published = useDocumentFindings(project.contract_id, !draftFindings)
  const findings = draftFindings ?? published
  const differences = findings?.reduce(
    (n, f) => n + (f.status === 'read' ? f.red_flags.length : 0),
    0,
  )
  return (
    <div className={styles.details}>
      {redFlags === 0 ? (
        <p className={styles.quiet}>No red flags in the records we checked.</p>
      ) : (
        <Disclosure label="Red flags" count={redFlags} primary>
          <RedFlags project={project} />
        </Disclosure>
      )}
      {project.data_gaps && project.data_gaps.length > 0 && (
        <Disclosure label="Missing in DPWH’s data" count={project.data_gaps.length}>
          <ul className={styles.gaps}>
            {project.data_gaps.map((gap) => (
              <li key={gap.field}>
                <code>{gap.field}</code>
                <span>{gap.note[0].toUpperCase() + gap.note.slice(1)}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {sites.length > 1 && (
        <Disclosure label="Sites" count={sites.length}>
          <Sites sites={sites} current={currentSite} onShowSite={onShowSite} />
        </Disclosure>
      )}
      <Disclosure label="Full record">
        <FullRecord project={project} />
      </Disclosure>
      <Disclosure label="Timeline">
        <Timeline project={project} />
      </Disclosure>
      <Disclosure label="Bidders" count={project.bidders.length}>
        <Bidders project={project} />
      </Disclosure>
      <Disclosure label="Documents" count={documents}>
        <Documents project={project} />
      </Disclosure>
      {findings && findings.length > 0 && (
        <Disclosure label="Document check" count={differences}>
          <DocumentCheck findings={findings} />
        </Disclosure>
      )}
      {project.photo_review && project.photo_review.findings.length > 0 && (
        <Disclosure label="Site photos" count={project.photo_review.findings.length}>
          <PhotoFindings review={project.photo_review} />
        </Disclosure>
      )}
      {project.ai_review && project.ai_review.length > 0 && (
        <Disclosure label="AI review" count={project.ai_review.length}>
          <AiReview findings={project.ai_review} />
        </Disclosure>
      )}
      <Disclosure label="Sources">
        <Sources project={project} sourceRecord={sourceRecord} />
      </Disclosure>
    </div>
  )
}
