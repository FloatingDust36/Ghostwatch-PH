import styles from './Legend.module.css'

const number = new Intl.NumberFormat('en-PH')

// A grouped area's color compares its share of flagged projects with the whole country's.
const AREA_LABELS = ['Usual for the country', 'Higher than usual', 'Much higher than usual']

export function Legend({
  bands,
  grouped,
  unmapped,
  showing,
}: {
  bands: readonly string[]
  grouped: boolean
  unmapped: number
  /** Set while filters are on: how many mapped projects the map is drawing. */
  showing?: { shown: number; total: number }
}) {
  const labels = grouped ? AREA_LABELS : bands
  return (
    <aside className={styles.legend} aria-label="Map legend">
      {showing && (
        <p className={styles.showing} data-testid="legend-showing">
          Showing {number.format(showing.shown)} of {number.format(showing.total)} projects on the
          map
        </p>
      )}
      <p className={styles.lead}>
        {grouped
          ? 'Nearby projects are grouped. Height shows how many red flags they have together; color compares their share of flagged projects with the whole country.'
          : 'Each kind of red flag in a project’s record makes its column taller.'}
      </p>
      <ul className={styles.list}>
        {labels.map((label, band) => (
          <li key={label}>
            <i className={styles.swatch} data-band={band} aria-hidden />
            {label}
          </li>
        ))}
      </ul>
      {unmapped > 0 && (
        <p className={styles.note}>
          {number.format(unmapped)} projects have no coordinates and aren’t pinned on the map.
        </p>
      )}
    </aside>
  )
}
