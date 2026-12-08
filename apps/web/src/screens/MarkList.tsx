import { useEffect, useId, useRef, useState } from 'react'
import type { ReviewStatus } from '../api/staff'
import { useFades } from '../components/useFades'
import fade from '../styles/fade.module.css'
import styles from './MarkList.module.css'
import { REVIEW_LABELS } from './projectWords'

/** One thing to mark, as the list names it. */
export interface MarkEntry {
  key: string
  /** The tab it is on. */
  tab: string
  title: string
  status: ReviewStatus
}

/**
 * How much is marked. Pressed, it opens into the list of everything to mark, tab by tab, each with
 * how it stands; pressing one goes to it. Escape or a press elsewhere closes the list.
 */
export function MarkList({
  entries,
  onPick,
}: {
  entries: MarkEntry[]
  onPick: (key: string) => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const listBox = useFades()
  const marked = entries.filter((e) => e.status !== 'new').length
  const tabs = [...new Set(entries.map((e) => e.tab))]

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      toggle.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={box} className={styles.marks}>
      {open && (
        <div id={id} className={styles.list} role="region" aria-label="What to check">
          <div ref={listBox} className={`${styles.scroll} ${fade.fades}`}>
            {tabs.map((tab) => (
              <section key={tab}>
                <h4>{tab}</h4>
                <ul>
                  {entries
                    .filter((e) => e.tab === tab)
                    .map((e) => (
                      <li key={e.key}>
                        <button
                          type="button"
                          data-status={e.status}
                          onClick={() => {
                            setOpen(false)
                            onPick(e.key)
                          }}
                        >
                          <span className={styles.dot} aria-hidden="true">
                            {e.status === 'accepted' ? '✓' : e.status === 'dismissed' ? '✕' : ''}
                          </span>
                          <span className={styles.title}>{e.title}</span>
                          <small>{REVIEW_LABELS[e.status]}</small>
                        </button>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
      <button
        ref={toggle}
        type="button"
        className={styles.meter}
        data-done={marked === entries.length}
        aria-expanded={open}
        aria-controls={id}
        disabled={entries.length === 0}
        onClick={() => setOpen((now) => !now)}
      >
        <span className={styles.count}>
          {entries.length === 0 ? (
            <strong>Nothing to check</strong>
          ) : (
            <span>
              <strong>
                {marked} of {entries.length}
              </strong>{' '}
              checked
            </span>
          )}
          {entries.length > 0 && (
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 10l4-4 4 4" />
            </svg>
          )}
        </span>
        <span className={styles.track} aria-hidden="true">
          <span style={{ width: `${entries.length ? (marked / entries.length) * 100 : 100}%` }} />
        </span>
      </button>
    </div>
  )
}
