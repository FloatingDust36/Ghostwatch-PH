import type { PlaceName } from './places'
import styles from './CenterPin.module.css'

/**
 * Marks the spot at the center of the map: the place the name (and a shared link) refers to.
 * Lifts while the map moves; lands with a spring when it stops, and the name pops out.
 */
export function CenterPin({ lifted, place }: { lifted: boolean; place: PlaceName | null }) {
  return (
    <div className={styles.anchor} data-lifted={lifted}>
      <span className={styles.shadow} aria-hidden />
      <svg className={styles.pin} viewBox="0 0 28 44" aria-hidden>
        <path className={styles.stem} d="M14 22v20" />
        <circle className={styles.head} cx="14" cy="13" r="10" />
        <circle className={styles.shine} cx="10.5" cy="9.5" r="3" />
      </svg>
      <div
        className={styles.label}
        role="status"
        aria-live="polite"
        aria-label="Place at the center of the map"
      >
        {place && !lifted && (
          <>
            <strong>{place.primary}</strong>
            {place.secondary && <span className={styles.secondary}>{place.secondary}</span>}
          </>
        )}
      </div>
    </div>
  )
}
