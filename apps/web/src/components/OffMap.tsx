import styles from './OffMap.module.css'

/** A small "Not on the map" badge, for search results. */
export function OffMapBadge() {
  return (
    <span className={styles.badge}>
      <i className={styles.icon} aria-hidden />
      Not on the map
    </span>
  )
}

/**
 * The card's note for a project without coordinates. `shows` is what the map shows instead: the
 * province (or region) its components' labels name, or null when they name neither.
 */
export function OffMapCallout({
  shows,
}: {
  shows: { kind: 'province' | 'region'; name: string } | null
}) {
  return (
    <div className={styles.callout} role="note">
      <i className={styles.icon} aria-hidden />
      <p>
        <strong>Not on the map.</strong>{' '}
        {shows
          ? `Its record has no coordinates. The map shows ${shows.name}, the ${shows.kind} its record names; the barangay and city or municipality aren’t recorded.`
          : 'This project has no location on record.'}
      </p>
    </div>
  )
}
