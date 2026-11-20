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
