import { motion } from 'motion/react'
import { useEffect, useId, useRef } from 'react'
import type { Manifest, Places } from '../data'
import { filterOptions, isFiltering, NO_FILTERS, toggle, type Filters } from '../state/filters'
import styles from './FilterPanel.module.css'

const number = new Intl.NumberFormat('en-PH')

type Kind = keyof Filters

const SECTIONS: { kind: Kind; title: string }[] = [
  { kind: 'groups', title: 'Kind of project' },
  { kind: 'bands', title: 'Risk' },
  { kind: 'signals', title: 'What we noticed' },
  { kind: 'regions', title: 'Region' },
]

/** The filter options, as toggle pills grouped by kind. */
export function FilterPanel({
  manifest,
  places,
  filters,
  matching,
  onChange,
  onClose,
}: {
  manifest: Manifest
  /** For the regions' readable labels. */
  places: Places
  filters: Filters
  /** How many projects pass the current filters. */
  matching: number
  onChange: (filters: Filters) => void
  onClose: () => void
}) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const options = filterOptions(manifest, places)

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
      if (!panel.current?.contains(target) && !target.closest('[data-filter-button]')) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  return (
    <motion.div
      ref={panel}
      className={styles.panel}
      role="dialog"
      aria-labelledby={`${id}-title`}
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
        <h2 id={`${id}-title`}>Filter projects</h2>
        {isFiltering(filters) && (
          <button type="button" className={styles.clear} onClick={() => onChange(NO_FILTERS)}>
            Clear all
          </button>
        )}
      </header>

      <div className={styles.body}>
        {SECTIONS.map(({ kind, title }) => (
          <fieldset key={kind} className={styles.section}>
            <legend>{title}</legend>
            <div className={styles.pills}>
              {options[kind].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={styles.pill}
                  aria-pressed={filters[kind].includes(option.value)}
                  onClick={() =>
                    onChange({ ...filters, [kind]: toggle(filters[kind], option.value) })
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <button type="button" className={styles.done} onClick={onClose}>
        {matching === 0
          ? 'No projects match'
          : `Show ${number.format(matching)} ${matching === 1 ? 'project' : 'projects'}`}
      </button>
    </motion.div>
  )
}

/** The top bar's button for the panel, with the number of active options. */
export function FilterButton({
  active,
  open,
  onClick,
}: {
  active: number
  open: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={styles.button}
      data-filter-button
      aria-expanded={open}
      aria-label={active ? `Filters (${active} on)` : 'Filters'}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
        <circle cx="16" cy="7" r="2.2" />
        <circle cx="10" cy="17" r="2.2" />
      </svg>
      {active > 0 && <span className={styles.badge}>{active}</span>}
    </button>
  )
}
