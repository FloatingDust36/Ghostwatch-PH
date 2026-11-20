import styles from './Skeleton.module.css'

/**
 * What is loading, drawn in its own shape: soft blocks that shimmer where the content will be,
 * instead of a line of text. Screen readers hear `label` once; the blocks themselves are hidden.
 */
export function Skeleton({
  label,
  shape = 'list',
  count = 3,
}: {
  /** What is loading, for screen readers ("Loading the reports"). */
  label: string
  /** list: cards in a column; columns: two side-by-side panels; table: rows; panel: one card. */
  shape?: 'list' | 'columns' | 'table' | 'panel'
  count?: number
}) {
  return (
    <div className={styles.skeleton} data-shape={shape} role="status" aria-live="polite">
      <span className={styles.hidden}>{label}…</span>
      {shape === 'list' &&
        Array.from({ length: count }, (_, k) => (
          <div key={k} className={styles.card} aria-hidden>
            <i className={styles.line} style={{ width: '32%' }} />
            <i className={styles.line} data-size="lg" style={{ width: '58%' }} />
            <i className={styles.line} style={{ width: '92%' }} />
            <i className={styles.line} style={{ width: '74%' }} />
          </div>
        ))}
      {shape === 'columns' &&
        [0, 1].map((k) => (
          <div key={k} className={styles.card} data-tall aria-hidden>
            <i className={styles.line} data-size="lg" style={{ width: '40%' }} />
            <i className={styles.line} style={{ width: '64%' }} />
            <i className={styles.block} />
            <i className={styles.line} style={{ width: '88%' }} />
            <i className={styles.line} style={{ width: '70%' }} />
          </div>
        ))}
      {shape === 'table' && (
        <div className={styles.card} aria-hidden>
          {Array.from({ length: count }, (_, k) => (
            <div key={k} className={styles.row}>
              <i className={styles.line} style={{ width: '18%' }} />
              <i className={styles.line} style={{ width: `${46 + ((k * 17) % 30)}%` }} />
              <i className={styles.line} style={{ width: '14%' }} />
            </div>
          ))}
        </div>
      )}
      {shape === 'panel' && (
        <div className={styles.card} data-tall aria-hidden>
          <i className={styles.line} data-size="lg" style={{ width: '36%' }} />
          <i className={styles.line} style={{ width: '80%' }} />
          <i className={styles.line} style={{ width: '72%' }} />
          <i className={styles.line} style={{ width: '86%' }} />
        </div>
      )}
    </div>
  )
}
