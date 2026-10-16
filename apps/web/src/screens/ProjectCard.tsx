import { motion, type Variants } from 'motion/react'
import { useEffect, useId, useRef } from 'react'
import { OffMapCallout } from '../components/OffMap'
import type { Project } from '../data'
import { contractorName, pesoExact, pesoShort, statusText } from '../format/record'
import { CardDetails } from './CardDetails'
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
  'Signals show where a closer look is warranted. They are not findings of wrongdoing.'

/** The open project: its risk band and the essentials of its official record. */
export function ProjectCard({
  project,
  band,
  bandLabel,
  place,
  offMap = null,
  from,
  mock = false,
  onOpenRelated = () => {},
  onClose,
}: {
  /** The full record, or null while it loads. */
  project: Project | null
  /** 0–2, or null when the project is not scored. Known before the record loads. */
  band: number | null
  bandLabel: string
  place: string
  /** For a project without coordinates: the barangay or town the map shows instead. */
  offMap?: { kind: 'barangay' | 'town'; name: string } | null
  /** The clicked column on screen, for the grow animation; null when opened from a link. */
  from: ScreenPoint | null
  /** Running on mock data: document links are placeholders, not real files. */
  mock?: boolean
  /** Open another project named in a signal (a near-duplicate). */
  onOpenRelated?: (contractId: string) => void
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
        <span className={styles.band} data-band={band ?? 'none'}>
          <i aria-hidden />
          {bandLabel}
        </span>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 14 14" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </header>

      {project ? (
        <>
          <p className={styles.id}>
            {project.contract_id} · {project.category_group}
          </p>
          <h2 id={`${id}-title`} className={styles.title} tabIndex={-1} ref={heading}>
            {project.description}
          </h2>
          <p className={styles.place}>{place}</p>
          {project.latitude === null && <OffMapCallout shows={offMap} />}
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
          <CardDetails project={project} mock={mock} onOpenRelated={onOpenRelated} />
        </>
      ) : (
        <div className={styles.loading} aria-label="Loading the project">
          <span />
          <span />
          <span />
        </div>
      )}

      <p className={styles.disclaimer}>{DISCLAIMER}</p>
    </motion.article>
  )
}
