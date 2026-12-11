import { motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { Busy } from '../components/Busy'
import type { PublicData } from '../data'
import { CitizenPost } from './CitizenPost'
import { mineFirst } from './feedMemory'
import styles from './ProjectReports.module.css'
import { useFeed } from './useFeed'

/**
 * One project's posts, sliding in from the right when its card's View Reports is pressed, the card
 * staying at the left (ADR 0074). On a phone it covers the screen. ✕, Esc, or Back closes it.
 */
export function ProjectReports({
  data,
  contractId,
  onClose,
  mine,
}: {
  data: PublicData
  contractId: string
  onClose: () => void
  /** The visitor's own published report (from the track page): first, and marked. */
  mine?: number
}) {
  const { feed, problem } = useFeed(data, contractId)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  // Esc closes the drawer alone, not the card under it: heard first, and stopped here.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const index = feed?.index.get(contractId)
  const description = index === undefined ? null : (feed!.descriptions[index] ?? null)

  return (
    <motion.aside
      className={styles.drawer}
      role="dialog"
      aria-labelledby="project-reports"
      initial={{ x: '110%' }}
      animate={{ x: 0 }}
      exit={{ x: '110%' }}
      transition={{ type: 'tween', ease: 'easeOut', duration: 0.28 }}
    >
      <header className={styles.top}>
        <div>
          <h2 id="project-reports" ref={heading} tabIndex={-1}>
            Reports
          </h2>
          <p>
            {contractId}
            {description && ` · ${description}`}
          </p>
        </div>
        <button
          type="button"
          className={styles.close}
          onClick={onClose}
          aria-label="Close the reports"
        >
          <svg viewBox="0 0 14 14" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </header>
      {!feed ? (
        <p className={styles.note} role={problem ? 'alert' : undefined}>
          {problem ?? <Busy>Loading the reports…</Busy>}
        </p>
      ) : (
        <div className={styles.scroll}>
          {feed.reports.length === 0 ? (
            <p className={styles.note}>No citizen reports on this project.</p>
          ) : (
            <ol aria-label="Citizen Reports">
              {mineFirst(feed.reports, mine).map((r) => (
                <CitizenPost
                  key={r.report_id}
                  report={r}
                  comments={feed.comments.get(`report:${r.report_id}`) ?? []}
                  yours={r.report_id === mine}
                />
              ))}
            </ol>
          )}
        </div>
      )}
    </motion.aside>
  )
}
