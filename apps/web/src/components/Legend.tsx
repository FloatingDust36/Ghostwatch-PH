import styles from './Legend.module.css'

const number = new Intl.NumberFormat('en-PH')

// A grouped area's color compares its red flags per project with the whole country's.
const AREA_LABELS = ['Usual for the country', 'Higher than usual', 'Much higher than usual']

/**
 * The visual key (A13 spec item 9, ADR 0040): three columns of rising height in the band colors,
 * one line, and "How to read this". Grouped (hex-bins), the colors compare a place with the
 * country; single columns, they are each project's own band.
 */
export function Legend({
  bands,
  grouped,
  unmapped,
  showing,
  onHowToRead,
}: {
  bands: readonly string[]
  grouped: boolean
  unmapped: number
  /** Set while filters are on: how many mapped projects the map is drawing. */
  showing?: { shown: number; total: number }
  /** Opens "About this map". */
  onHowToRead?: () => void
}) {
  const labels = grouped ? AREA_LABELS : bands
  return (
    <aside className={styles.legend} aria-label="Map legend" data-grouped={grouped}>
      {showing && (
        <p className={styles.showing} data-testid="legend-showing">
          Showing {number.format(showing.shown)} of {number.format(showing.total)} projects on the
          map
        </p>
      )}
      {/* Keyed by what it explains, so it changes with the map's hand-off: fading over, its
          columns rising as the map's do. */}
      <div key={String(grouped)} className={styles.change}>
        <p className={styles.title}>
          {grouped ? 'Places compared with the whole country' : 'Each project’s red flags'}
        </p>
        <ul className={styles.bars}>
          {labels.map((label, band) => (
            <li key={label}>
              <i className={styles.bar} data-band={band} aria-hidden />
              {label}
            </li>
          ))}
        </ul>
        <p className={styles.lead}>
          {grouped
            ? 'Taller means more red flags gathered there.'
            : 'Each kind of red flag in a project’s record makes its column taller.'}
          {onHowToRead && (
            <>
              {' '}
              <button type="button" className={styles.how} onClick={onHowToRead}>
                How to read this
              </button>
            </>
          )}
        </p>
      </div>
      {unmapped > 0 && (
        <p className={styles.note}>
          {number.format(unmapped)} projects have no coordinates and aren’t pinned on the map.
        </p>
      )}
    </aside>
  )
}
