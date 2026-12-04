import type { Manifest, Places } from '../data'
import { filterOptions, NO_FILTERS, type Filters } from '../state/filters'
import styles from './FilterChips.module.css'

/** The active filters, each removable on its own. */
export function FilterChips({
  manifest,
  places,
  filters,
  onChange,
}: {
  manifest: Manifest
  places: Places
  filters: Filters
  onChange: (filters: Filters) => void
}) {
  const options = filterOptions(manifest, places)
  const chips = (Object.keys(filters) as (keyof Filters)[]).flatMap((kind) =>
    filters[kind].map((value) => ({
      kind,
      value,
      label: options[kind].find((o) => o.value === value)?.label ?? String(value),
    })),
  )
  if (chips.length === 0) return null
  return (
    <ul className={styles.chips} aria-label="Active filters">
      {chips.map(({ kind, value, label }) => (
        <li key={`${kind}-${value}`}>
          <button
            type="button"
            className={styles.chip}
            aria-label={`Remove filter: ${label}`}
            onClick={() =>
              onChange({ ...filters, [kind]: filters[kind].filter((v) => v !== value) })
            }
          >
            {label}
            <svg viewBox="0 0 14 14" aria-hidden>
              <path d="M4 4l6 6M10 4l-6 6" />
            </svg>
          </button>
        </li>
      ))}
      {chips.length > 1 && (
        <li>
          <button type="button" className={styles.clear} onClick={() => onChange(NO_FILTERS)}>
            Clear All
          </button>
        </li>
      )}
    </ul>
  )
}
