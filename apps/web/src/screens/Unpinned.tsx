import { motion } from 'motion/react'
import { useEffect, useId, useState } from 'react'
import { Marker } from 'react-map-gl/maplibre'
import type { PublicData } from '../data'
import offMap from '../components/OffMap.module.css'
import styles from './Unpinned.module.css'

/** A list longer than this asks you to zoom in instead. */
const LIST_LIMIT = 100

const number = new Intl.NumberFormat('en-PH')

/**
 * "12 not pinned" at the center of the place the summary is about, when it's a city or
 * municipality or a barangay (levels.ts) and has sites with no map point. One badge only: a badge
 * on every place crowds the map. Tapping it lists those projects.
 */
export function UnpinnedBadge({
  name,
  center,
  count,
  onOpen,
}: {
  /** The place, as the summary names it ("Malolos City", "Brgy. Atlag"). */
  name: string
  center: [number, number]
  count: number
  onOpen: () => void
}) {
  const [longitude, latitude] = center
  return (
    <Marker
      longitude={longitude}
      latitude={latitude}
      anchor="top"
      offset={[0, 60]} // below the center pin, which often stands near the place's center too
      // Above the columns' layer (which sits over the map's markers), under the map controls.
      style={{ zIndex: 3 }}
    >
      <button
        type="button"
        className={`${offMap.badge} ${styles.badge}`}
        data-testid="unpinned-badge"
        aria-label={`${count} not pinned in ${name}: list them`}
        onClick={(event) => {
          event.stopPropagation()
          onOpen()
        }}
      >
        <i className={offMap.icon} aria-hidden />
        {number.format(count)} not pinned
      </button>
    </Marker>
  )
}

/** The projects behind a "not pinned" count, each opening its card. */
export function UnpinnedList({
  data,
  place,
  projects,
  onPick,
  onClose,
  kind = 'unpinned',
}: {
  data: PublicData
  /** Where they are: "Malolos City", "Central Luzon (Region III)". */
  place: string
  projects: number[]
  onPick: (index: number) => void
  onClose: () => void
  /** The projects not pinned there (the badge), or all of them, most red flags first (the place
   * card's "See these projects"). */
  kind?: 'unpinned' | 'all'
}) {
  const id = useId()
  const [text, setText] = useState<{ ids: readonly string[]; descriptions: readonly string[] }>()
  useEffect(() => {
    let cancelled = false
    void Promise.all([data.ids(), data.descriptions()]).then(([ids, descriptions]) => {
      if (!cancelled) setText({ ids, descriptions })
    })
    return () => {
      cancelled = true
    }
  }, [data])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const shown = projects.slice(0, LIST_LIMIT)
  return (
    <motion.section
      className={styles.list}
      role="dialog"
      aria-labelledby={`${id}-title`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0, transition: { type: 'spring', stiffness: 380, damping: 30 } }}
      exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
    >
      <header className={styles.head}>
        <h2 id={`${id}-title`}>
          {number.format(projects.length)} {kind === 'all' ? 'projects' : 'not pinned'} in {place}
        </h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 14 14" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" />
          </svg>
        </button>
      </header>
      <p className={styles.lead}>
        {kind === 'all'
          ? 'Most red flags first. Open one to see its record and red flags.'
          : 'Their records name this place but give no exact spot, so they have no column.'}
      </p>
      <ul className={styles.items} aria-busy={!text}>
        {shown.map((index) => {
          const band = data.projects.band[index]
          return (
            <li key={index}>
              <button type="button" onClick={() => onPick(index)}>
                <i className={styles.band} data-band={band} />
                <span>
                  <strong>{text?.descriptions[index] ?? '…'}</strong>
                  <small>{text?.ids[index]}</small>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {projects.length > shown.length && (
        <p className={styles.more}>
          And {number.format(projects.length - shown.length)} more.{' '}
          {kind === 'all'
            ? 'Zoom in to a smaller place, or browse them all in the table.'
            : 'Zoom in closer to see them all.'}
        </p>
      )}
    </motion.section>
  )
}
