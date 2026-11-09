import { motion } from 'motion/react'
import { useEffect, useId, useRef } from 'react'
import { RED_FLAG_CODES, type Manifest } from '../data'
import { RED_FLAG_CHECKS, RED_FLAG_LABELS } from '../format/redFlags'
import styles from './AboutPanel.module.css'

/** What the bands mean, in the ledger's terms (ghostwatch_core.ledger.record.band). */
const BAND_RULES = [
  'No red flags in the record.',
  'One or two kinds of red flag.',
  'Three or more kinds of red flag.',
]

/** The basemap's sources, credited here as well as in the map's corner. */
const BASEMAP = [
  {
    name: 'OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    license: 'ODbL',
  },
  { name: 'OpenMapTiles', url: 'https://openmaptiles.org/', license: 'BSD and CC-BY 4.0' },
  { name: 'OpenFreeMap', url: 'https://openfreemap.org/', license: 'map tiles' },
]

/** "About this map": the columns and bands, each red flag, the borders, and every source. */
export function AboutPanel({ manifest, onClose }: { manifest: Manifest; onClose: () => void }) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)

  // Close on Escape, or on a click anywhere outside the panel and its button.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (!panel.current?.contains(target) && !target.closest('[data-about-button]')) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  useEffect(() => panel.current?.focus(), [])

  return (
    <motion.div
      ref={panel}
      className={styles.panel}
      role="dialog"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      initial={{ opacity: 0, scale: 0.92, y: -8 }}
      animate={{
        opacity: 1,
        scale: 1,
        y: 0,
        transition: { type: 'spring', stiffness: 380, damping: 28 },
      }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
    >
      <header className={styles.head}>
        <h2 id={`${id}-title`}>About this map</h2>
        <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <div className={styles.body}>
        <p className={styles.lead}>
          Every DPWH infrastructure project with coordinates in its record, pinned where those
          coordinates are. Red flags are gaps or contradictions in the public record. They show
          where a closer look is warranted; they are not findings of wrongdoing, and many have
          ordinary explanations, such as a typing error.
        </p>

        <section aria-labelledby={`${id}-columns`}>
          <h3 id={`${id}-columns`}>Columns and colors</h3>
          <p>
            Each column is one site of a project. Each kind of red flag in the project’s record
            makes it taller, and its color gives the band:
          </p>
          <ul className={styles.bands}>
            {manifest.lookups.bands.map((label, band) => (
              <li key={label}>
                <i className={styles.swatch} data-band={band} aria-hidden />
                <span>
                  <strong>{label}</strong> {BAND_RULES[band]}
                </span>
              </li>
            ))}
          </ul>
          <p>
            Zoomed out, nearby projects are grouped. A group’s height shows how many red flags its
            projects have together; its color compares their red flags per project with the whole
            country’s.
          </p>
        </section>

        <section aria-labelledby={`${id}-flags`}>
          <h3 id={`${id}-flags`}>What each red flag checks</h3>
          <dl className={styles.flags}>
            {RED_FLAG_CODES.map((code) => (
              <div key={code}>
                <dt>{RED_FLAG_LABELS[code]}</dt>
                <dd>{RED_FLAG_CHECKS[code]}</dd>
              </div>
            ))}
          </dl>
          <p>
            For some projects, the contract documents DPWH publishes are also read and compared with
            the record. A reviewer checks every result before it appears on a project’s card, under
            “Document check”.
          </p>
        </section>

        <section aria-labelledby={`${id}-borders`}>
          <h3 id={`${id}-borders`}>Borders and place names</h3>
          <p>
            Borders and place names come from NAMRIA’s boundaries, published by OCHA, with the PSA’s
            official codes. The borders are approximate, not legal boundaries (those belong to the
            Land Management Bureau), so a spot right at a border may be named after its neighbor.
          </p>
        </section>

        <section aria-labelledby={`${id}-sources`}>
          <h3 id={`${id}-sources`}>Sources</h3>
          <ul className={styles.sources}>
            <li>
              Project records: the Department of Public Works and Highways (DPWH), as collected by
              BetterGov.
            </li>
            {manifest.sources.map((source) => (
              <li key={source.name}>
                {source.url ? <a href={source.url}>{source.name}</a> : source.name}
                {source.license && ` · ${source.license}`} · retrieved{' '}
                {source.retrieved_at.slice(0, 10)}
              </li>
            ))}
            {BASEMAP.map((source) => (
              <li key={source.name}>
                Basemap: <a href={source.url}>{source.name}</a> · {source.license}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </motion.div>
  )
}

/** The top bar's button for the panel. */
export function AboutButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={styles.button}
      data-about-button
      aria-expanded={open}
      aria-label="About this map"
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6M12 7.5v.5" />
      </svg>
    </button>
  )
}
