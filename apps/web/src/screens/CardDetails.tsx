import { AnimatePresence, motion } from 'motion/react'
import { useId, useState, type ReactNode } from 'react'
import type { Project } from '../data'
import { contractorName, NOT_RECORDED, pesoExact } from '../format/record'
import { documentName, explainRedFlags } from '../format/redFlags'
import { gapHeight, gapText, shortDate, timeline } from '../format/timeline'
import styles from './CardDetails.module.css'
import page from '../components/Page.module.css'
import type { DocumentFinding } from '../api/documents'
import { useDocumentFindings } from '../state/documentFindings'
import { DocumentCheck } from './DocumentCheck'

const reveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1, transition: { duration: 0.5, ease: [0.2, 0.9, 0.3, 1] } },
  exit: { height: 0, opacity: 0, transition: { duration: 0.25 } },
} as const

/** A row that opens to show more, and closes again (progressive disclosure). */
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

/** Where a record came from, in words: the dataset it was read from, or DPWH's site itself. */
function sourceOf(project: Project): { text: string; url?: string; license?: string } {
  if (project.source.startsWith('huggingface.co/datasets/bettergovph/dpwh-transparency-data')) {
    return {
      text: 'DPWH’s transparency data, as published by BetterGov',
      url: 'https://huggingface.co/datasets/bettergovph/dpwh-transparency-data',
      license: 'CC0: free for anyone to use',
    }
  }
  if (project.source.startsWith('api.transparency.dpwh.gov.ph')) {
    return { text: 'DPWH’s transparency site, read directly and imported by an administrator' }
  }
  return { text: project.source }
}

/**
 * Where this comes from: the record's source, when it was retrieved, and the ledger snapshot it
 * is in; and the whole record, every field as GhostWatch publishes it, to read or download.
 */
function Provenance({ project }: { project: Project }) {
  const [whole, setWhole] = useState(false)
  const id = useId()
  const source = sourceOf(project)
  const json = JSON.stringify(project, null, 2)
  const download = () => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${project.contract_id}-ghostwatch-${project.snapshot_id}.json`
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className={styles.provenance}>
      <p>
        From{' '}
        {source.url ? (
          <a href={source.url} target="_blank" rel="noopener noreferrer">
            {source.text}
          </a>
        ) : (
          source.text
        )}
        {source.license && ` (${source.license})`}, retrieved{' '}
        {shortDate(project.retrieved_at.slice(0, 10))}. In GhostWatch’s ledger snapshot{' '}
        {project.snapshot_id}.
      </p>
      <p className={styles.quietNote}>
        The red flags are worked out from this record; the documents link to DPWH’s own files.
      </p>
      <div className={styles.provenanceActions}>
        <button
          type="button"
          className={`${page.secondary} ${styles.compact}`}
          aria-expanded={whole}
          aria-controls={id}
          onClick={() => setWhole((w) => !w)}
        >
          {whole ? 'Hide the whole record' : 'See the whole record'}
        </button>
        <button type="button" className={`${page.secondary} ${styles.compact}`} onClick={download}>
          Download it (JSON)
        </button>
      </div>
      {whole && (
        <pre id={id} className={styles.raw} tabIndex={0} aria-label="The whole record">
          {json}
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
}: {
  project: Project
  /** The project's sites; listed when there is more than one. */
  sites?: SiteItem[]
  currentSite?: number | null
  onShowSite?: (row: number) => void
  /** A draft's document findings (the admin screen), instead of the published ones. */
  draftFindings?: DocumentFinding[]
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
      <Disclosure label="Where this comes from">
        <Provenance project={project} />
      </Disclosure>
    </div>
  )
}
