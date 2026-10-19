import styles from './AreaSummary.module.css'

const number = new Intl.NumberFormat('en-PH')

/**
 * One line about the area in view. Not a dashboard: the map is the main thing. Not a live
 * region either: it changes with every move, and announcing each change would be noise. When
 * some of the area's projects aren't pinned on the map, the line ends with how many, which opens
 * their list.
 */
export function AreaSummary({
  text,
  unpinned = 0,
  onShowUnpinned = () => {},
}: {
  text: string
  unpinned?: number
  onShowUnpinned?: () => void
}) {
  return (
    <p className={styles.summary} data-testid="area-summary">
      {text}
      {unpinned > 0 && (
        <>
          {' · '}
          <button type="button" className={styles.unpinned} onClick={onShowUnpinned}>
            {number.format(unpinned)} not pinned
          </button>
        </>
      )}
    </p>
  )
}
