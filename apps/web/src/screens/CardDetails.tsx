import { AnimatePresence, motion } from 'motion/react'
import { Fragment, useEffect, useId, useState, type ReactNode } from 'react'
import type { Comment } from '../api/comments'
import { findingCount, type ProcessingReport } from '../api/processing'
import { publishedAt, publishedRecord } from '../api/published'
import { loadPublicData, type Project } from '../data'
import { contractorName, NOT_RECORDED, pesoExact } from '../format/record'
import { documentTitle, explainRedFlags } from '../format/redFlags'
import { gapHeight, gapText, shortDate, timeline } from '../format/timeline'
import { AiFindings } from './AiFindings'
import styles from './CardDetails.module.css'
import page from '../components/Page.module.css'
import { Busy } from '../components/Busy'

const reveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1, transition: { duration: 0.5, ease: [0.2, 0.9, 0.3, 1] } },
  exit: { height: 0, opacity: 0, transition: { duration: 0.25 } },
} as const

/** A field's name as the record has it, wrapping (when it must) only after a dot. */
function FieldName({ name }: { name: string }) {
  return name.split('.').map((part, k) => (
    <Fragment key={k}>
      {k > 0 && (
        <>
          .<wbr />
        </>
      )}
      {part}
    </Fragment>
  ))
}

/** A row that opens to show more, and closes again (progressive disclosure). */
function Disclosure({
  label,
  count,
  primary = false,
  ai = false,
  children,
}: {
  label: string
  count?: number
  primary?: boolean
  /** A primary row in the AI's color, apart from the red flags the rules raise. */
  ai?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <section className={primary ? styles.primarySection : styles.section}>
      <button
        type="button"
        className={primary ? `${styles.primary} ${ai ? styles.ai : ''}` : styles.row}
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
        const label = documentTitle(doc)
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
 * Sources: where the record came from, when it was published (or, for the map's own files, when
 * it was retrieved), and the record exactly as it was received (untouched: the source's own names
 * and values), to read or download.
 */
function Sources({
  project,
  sourceRecord,
}: {
  project: Project
  sourceRecord?: SourceRecordLoader
}) {
  const [shown, setShown] = useState(false)
  const [received, setReceived] = useState<Received>({ state: 'idle' })
  const id = useId()
  // A project fetched from DPWH's API was published from the admin screen, and DPWH's answer is
  // public with it (ADR 0077); the published files' copy would be an older record.
  const fromApi = project.source.startsWith('api.transparency.dpwh.gov.ph')
  const loader = sourceRecord ?? (fromApi ? publishedRecord : loadSourceRecord)
  // A project an administrator published says when that was; the retrieval date stays in its data.
  const [published, setPublished] = useState<string | null>(null)
  useEffect(() => {
    if (!fromApi) return
    let current = true
    void publishedAt(project.contract_id).then((at) => current && setPublished(at))
    return () => {
      current = false
    }
  }, [fromApi, project.contract_id])

  const load = async (): Promise<Record<string, unknown> | null> => {
    if (received.state === 'ready') return received.record
    setReceived({ state: 'loading' })
    try {
      const record = await loader(project.contract_id)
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
          <dt>{published ? 'Published on' : 'Retrieved'}</dt>
          <dd>{shortDate((published ?? project.retrieved_at).slice(0, 10))}</dd>
        </div>
      </dl>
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
          {shown ? 'Hide the Record as Received' : 'See the Record as Received'}
        </button>
        <button
          type="button"
          className={`${page.secondary} ${styles.compact}`}
          onClick={() => void download()}
        >
          Download It (JSON)
        </button>
      </div>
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

/** What the AI found in the project, with the comments on it. */
export interface CardFindings {
  report: ProcessingReport
  comments: Comment[]
}

/** The card's full record, opened a section at a time: the rules' red flags first, then what the
 *  AI found, kept apart from them (ADR 0096). */
export function CardDetails({
  project,
  sites = [],
  currentSite = null,
  onShowSite = () => {},
  sourceRecord,
  aiFindings = null,
}: {
  project: Project
  /** What the AI found, when the project has been processed. */
  aiFindings?: CardFindings | null
  /** The project's sites; listed when there is more than one. */
  sites?: SiteItem[]
  currentSite?: number | null
  onShowSite?: (row: number) => void
  /** Where the record as received comes from, if not the published files. */
  sourceRecord?: SourceRecordLoader
}) {
  const redFlags = explainRedFlags(project).length
  const documents = DOCUMENTS.filter((doc) => project[`${doc}_url`]).length
  return (
    <div className={styles.details}>
      {redFlags === 0 ? (
        <p className={styles.quiet}>No red flags in the records we checked.</p>
      ) : (
        <Disclosure label="Red Flags" count={redFlags} primary>
          <RedFlags project={project} />
        </Disclosure>
      )}
      {aiFindings && (
        <Disclosure label="AI Findings" count={findingCount(aiFindings.report)} primary ai>
          <AiFindings {...aiFindings} />
        </Disclosure>
      )}
      {project.data_gaps && project.data_gaps.length > 0 && (
        <Disclosure label="Missing in DPWH’s Data" count={project.data_gaps.length}>
          <dl className={styles.record}>
            {project.data_gaps.map((gap) => (
              <div key={gap.field}>
                <dt>
                  <code>
                    <FieldName name={gap.field} />
                  </code>
                </dt>
                <dd>{gap.note[0].toUpperCase() + gap.note.slice(1)}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}
      {sites.length > 1 && (
        <Disclosure label="Sites" count={sites.length}>
          <Sites sites={sites} current={currentSite} onShowSite={onShowSite} />
        </Disclosure>
      )}
      <Disclosure label="Full Record">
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
      <Disclosure label="Sources">
        <Sources project={project} sourceRecord={sourceRecord} />
      </Disclosure>
    </div>
  )
}
