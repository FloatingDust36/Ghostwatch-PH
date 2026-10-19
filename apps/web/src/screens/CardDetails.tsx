import { AnimatePresence, motion } from 'motion/react'
import { useId, useState, type ReactNode } from 'react'
import type { Project } from '../data'
import { contractorName, NOT_RECORDED, pesoExact } from '../format/record'
import { documentName, explainSignal } from '../format/signals'
import { gapHeight, gapText, shortDate, timeline } from '../format/timeline'
import styles from './CardDetails.module.css'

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

function Signals({
  project,
  onOpenRelated,
}: {
  project: Project
  onOpenRelated: (contractId: string) => void
}) {
  const signals = project.risk?.signals ?? []
  return (
    <ul className={styles.signals}>
      {signals.map((signal, k) => {
        const text = explainSignal(signal)
        return (
          <motion.li
            key={signal.code}
            className={styles.signal}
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
            {text.related && (
              <button
                type="button"
                className={styles.related}
                onClick={() => onOpenRelated(text.related!)}
              >
                Open {text.related}
              </button>
            )}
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
    [
      'Citizen reports on DPWH’s site',
      project.report_count == null ? NOT_RECORDED : String(project.report_count),
    ],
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

function Documents({ project, mock }: { project: Project; mock: boolean }) {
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
            ) : mock ? (
              <span>
                {label} <small className={styles.mockDoc}>Mock document</small>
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

/** The card's full record, opened a section at a time. */
export function CardDetails({
  project,
  mock,
  onOpenRelated,
  sites = [],
  currentSite = null,
  onShowSite = () => {},
}: {
  project: Project
  mock: boolean
  onOpenRelated: (contractId: string) => void
  /** The project's sites; listed when there is more than one. */
  sites?: SiteItem[]
  currentSite?: number | null
  onShowSite?: (row: number) => void
}) {
  const signals = project.risk?.signals ?? []
  const documents = DOCUMENTS.filter((doc) => project[`${doc}_url`]).length
  return (
    <div className={styles.details}>
      {!project.risk ? (
        <p className={styles.quiet}>
          Not yet scored: it’s still in procurement, so there’s no award to look at yet.
        </p>
      ) : signals.length === 0 ? (
        <p className={styles.quiet}>Nothing unusual in the records we checked.</p>
      ) : (
        <Disclosure label="What we noticed" count={signals.length} primary>
          <Signals project={project} onOpenRelated={onOpenRelated} />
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
        <Documents project={project} mock={mock} />
      </Disclosure>
    </div>
  )
}
