import styles from './Legend.module.css'

const number = new Intl.NumberFormat('en-PH')

// A grouped area's color compares its red flags per project with the whole country's.
const AREA_LABELS = ['Usual for the country', 'Higher than usual', 'Much higher than usual']

/** One entry of the key: its bars, each a color tone (0 calm, 1 amber, 2 red) and a height step. */
type Entry = { label: string; bars: { tone: number; step: number }[] }

/**
 * The visual key (A13 spec item 9, ADR 0040): bars in the map's colors, one line, and "How to read
 * this". Grouped (hex-bins), three bars of rising height compare a place with the country; single
 * columns, each project's own band (ADR 0041): calm, or red and taller with each kind of red flag.
 */
export function Legend({
  bands,
  grouped,
  unmapped,
  showing,
  reports = false,
  onHowToRead,
}: {
  bands: readonly string[]
  grouped: boolean
  unmapped: number
  /** Set while filters are on: how many mapped projects the map is drawing. */
  showing?: { shown: number; total: number }
  /** Whether the map marks projects with published citizen reports. */
  reports?: boolean
  /** Opens "About this map". */
  onHowToRead?: () => void
}) {
  const entries: Entry[] = grouped
    ? AREA_LABELS.map((label, tone) => ({ label, bars: [{ tone, step: tone }] }))
    : [
        { label: bands[0], bars: [{ tone: 0, step: 0 }] },
        { label: bands[1], bars: [0, 1, 2].map((step) => ({ tone: 2, step })) },
      ]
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
          {entries.map(({ label, bars }) => (
            <li key={label}>
              <span className={styles.stack} aria-hidden>
                {bars.map(({ tone, step }) => (
                  <i key={step} className={styles.bar} data-tone={tone} data-step={step} />
                ))}
              </span>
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
      {reports && (
        <p className={styles.reports}>
          <i className={styles.disc} aria-hidden>
            2
          </i>
          Published citizen reports on a project. Tap to read them.
        </p>
      )}
      {unmapped > 0 && (
        <p className={styles.note}>
          {number.format(unmapped)} projects have no coordinates and aren’t pinned on the map.
        </p>
      )}
    </aside>
  )
}
