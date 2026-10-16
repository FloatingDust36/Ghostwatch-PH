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
 * The card's note for a project without coordinates. `shows` is what the map shows instead:
 * the barangay or town the record names, or null when it names neither.
 */
export function OffMapCallout({
  shows,
}: {
  shows: { kind: 'barangay' | 'town'; name: string } | null
}) {
  return (
    <div className={styles.callout} role="note">
      <i className={styles.icon} aria-hidden />
      <p>
        <strong>Not on the map.</strong>{' '}
        {shows
          ? `Its exact spot isn’t recorded. The map shows ${shows.name}, the ${shows.kind} its record names.`
          : 'This project has no location on record.'}
      </p>
    </div>
  )
}
