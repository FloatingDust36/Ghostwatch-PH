import { motion, type Variants } from 'motion/react'
import { useEffect, useId, useRef, type Ref } from 'react'
import type { Project } from '../data'
import { contractorName, pesoExact, pesoShort, statusText } from '../format/record'
import { CardDetails, type CardFindings, type SiteItem } from './CardDetails'
import styles from './ProjectCard.module.css'

export interface ScreenPoint {
  x: number
  y: number
}

// Where the card sits on wide screens (matches ProjectCard.module.css): it grows out of the
// clicked column toward this spot, and shrinks back into the column on close.
const CARD_CENTER = { x: 16 + 380 / 2, y: 88 + 170 }
const narrow = () => window.matchMedia?.('(max-width: 720px)').matches ?? false

const spring = { type: 'spring', stiffness: 300, damping: 26 } as const

const toward = (point: ScreenPoint | null) => {
  if (narrow()) return { y: '100%', opacity: 1, scale: 1, x: 0 } // phones: a bottom sheet
  if (!point) return { opacity: 0, scale: 0.96, x: 0, y: 12 }
  return { opacity: 0, scale: 0.12, x: point.x - CARD_CENTER.x, y: point.y - CARD_CENTER.y }
}

const variants: Variants = {
  hidden: (point: ScreenPoint | null) => toward(point),
  shown: { opacity: 1, scale: 1, x: 0, y: 0, transition: spring },
  leave: (point: ScreenPoint | null) => ({
    ...toward(point),
    transition: { duration: 0.34, ease: [0.5, 0, 0.75, 0] },
  }),
}

const DISCLAIMER =
  'Red flags show where a closer look is warranted. They are not findings of wrongdoing.'

/* The card's parts, shared with the admin screen's page of a draft, so both read the same. */

/** The card's risk band. */
export function CardBand({ band, label }: { band: number | null; label: string }) {
  return (
    <span className={styles.band} data-band={band ?? 'none'}>
      <i aria-hidden />
      {label}
    </span>
  )
}

/** Which project: its ID and kind, description, place, contractor, amount and status. */
export function CardEssentials({
  project,
  place,
  siteCount,
  titleId,
  titleRef,
}: {
  project: Project
  /** Where the site in view is. */
  place: string
  siteCount: number
  titleId?: string
  titleRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <>
      <p className={styles.id}>
        {project.contract_id} · {project.category_group}
      </p>
      <h2 id={titleId} className={styles.title} tabIndex={-1} ref={titleRef}>
        {project.description}
      </h2>
      <p className={styles.place}>
        {place}
        {siteCount > 1 && <span className={styles.more}> · one of {siteCount} sites</span>}
      </p>
      <dl className={styles.facts}>
        <div className={styles.wide}>
          <dt>Contractor</dt>
          <dd>{contractorName(project.contractor_raw)}</dd>
        </div>
        <div>
          <dt>Contract amount</dt>
          <dd title={pesoExact(project.award_amount)}>{pesoShort(project.award_amount)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{statusText(project.status, project.progress)}</dd>
        </div>
      </dl>
    </>
  )
}

/** What red flags are, and are not. */
export function CardDisclaimer() {
  return <p className={styles.disclaimer}>{DISCLAIMER}</p>
}

/** The open project: its risk band and the essentials of its official record. */
export function ProjectCard({
  project,
  band,
  bandLabel,
  place,
  sites = [],
  currentSite = null,
  onShowSite = () => {},
  reports = null,
  aiFindings = null,
  onShowReports = () => {},
  from,
  onClose,
}: {
  /** The full record, or null while it loads. */
  project: Project | null
  /** 0–2, from its kinds of red flag. Known before the record loads. */
  band: number | null
  bandLabel: string
  /** Where the site in view is. */
  place: string
  /** All of the project's sites (listed when there are several), and the one in view. */
  sites?: SiteItem[]
  currentSite?: number | null
  onShowSite?: (row: number) => void
  /** How many published citizen reports it has (null until known). */
  reports?: number | null
  /** What the AI found in it and a watcher accepted (null: nothing, or not known yet). */
  aiFindings?: CardFindings | null
  /** Show them (the Reports view, searched for this project). */
  onShowReports?: () => void
  /** The clicked column on screen, for the grow animation; null when opened from a link. */
  from: ScreenPoint | null
  onClose: () => void
}) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Move keyboard focus to the card once its record is there, so screen readers announce it.
  useEffect(() => {
    if (project) heading.current?.focus({ preventScroll: true })
  }, [project])

  return (
    <motion.article
      className={styles.card}
      role="dialog"
      aria-labelledby={`${id}-title`}
      aria-busy={!project}
      custom={from}
      variants={variants}
      initial="hidden"
      animate="shown"
      exit="leave"
    >
      <header className={styles.top}>
        <CardBand band={band} label={bandLabel} />
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 14 14" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </header>

      {project ? (
        <>
          <CardEssentials
            project={project}
            place={place}
            siteCount={sites.length}
            titleId={`${id}-title`}
            titleRef={heading}
          />
          <CardDetails
            project={project}
            sites={sites}
            currentSite={currentSite}
            onShowSite={onShowSite}
            aiFindings={aiFindings}
          />
          <div className={styles.actions}>
            <a
              className={styles.report}
              href={`/report?project=${encodeURIComponent(project.contract_id)}`}
              aria-label="Report what you see at this project"
            >
              Report
            </a>
            <button
              type="button"
              className={styles.reports}
              disabled={reports === 0}
              onClick={onShowReports}
            >
              {reports === 0 ? (
                'No Reports Yet'
              ) : (
                <>
                  View Reports {reports !== null && <span className={styles.count}>{reports}</span>}
                </>
              )}
            </button>
          </div>
        </>
      ) : (
        <div className={styles.loading} aria-label="Loading the project">
          <span />
          <span />
          <span />
        </div>
      )}

      <CardDisclaimer />
    </motion.article>
  )
}
