import styles from './Legend.module.css'

const number = new Intl.NumberFormat('en-PH')

// A grouped area's color compares its share of flagged projects with the whole country's.
const AREA_LABELS = ['Usual for the country', 'Higher than usual', 'Much higher than usual']

export function Legend({
  bands,
  grouped,
  unmapped,
}: {
  bands: readonly string[]
  grouped: boolean
  unmapped: number
}) {
  const labels = grouped ? AREA_LABELS : bands
  return (
    <aside className={styles.legend} aria-label="Map legend">
      <p className={styles.lead}>
        {grouped
          ? 'Nearby projects are grouped. Height shows how many are worth a closer look; color compares their share with the whole country.'
          : 'Taller columns mean more unusual signals in a project’s records.'}
      </p>
      <ul className={styles.list}>
        {labels.map((label, band) => (
          <li key={label}>
            <i className={styles.swatch} data-band={band} aria-hidden />
            {label}
          </li>
        ))}
        {!grouped && (
          <li className={styles.unscored}>
            <i className={styles.swatch} data-band="none" aria-hidden />
            Not yet scored (still in procurement)
          </li>
        )}
      </ul>
      {unmapped > 0 && (
        <p className={styles.note}>
          {number.format(unmapped)} projects have no location and aren’t on the map.
        </p>
      )}
    </aside>
  )
}
