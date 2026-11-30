import styles from './StageFlow.module.css'

/** The four stages a project goes through on the Import Project tab, in order. */
export type Stage = 'fetch' | 'process' | 'review' | 'publish'

const STAGES: { key: Stage; name: string }[] = [
  { key: 'fetch', name: 'Fetch' },
  { key: 'process', name: 'Process' },
  { key: 'review', name: 'Review' },
  { key: 'publish', name: 'Publish' },
]

/**
 * The stages as a row of steps joined by arrows, each with how many projects are at it. Pressing
 * one shows only those projects (pressed again, all); Fetch shows every project found. An arrow
 * moves while work is going through it: the fetch is running (Fetch to Process), or a project
 * is being processed (Process to Review).
 */
export function StageFlow({
  counts,
  picked,
  onPick,
  fetching,
  processing,
}: {
  counts: Record<Stage, number>
  /** The stage the list is narrowed to, or null for all. */
  picked: Stage | null
  onPick: (stage: Stage | null) => void
  fetching: boolean
  processing: boolean
}) {
  const moving = [fetching, processing, false]
  return (
    <nav aria-label="The stages of a project" className={styles.nav}>
      <ol className={styles.flow}>
        {STAGES.map((stage, index) => (
          <li key={stage.key} className={styles.item}>
            <button
              type="button"
              className={styles.stage}
              data-stage={stage.key}
              aria-pressed={picked === stage.key}
              data-busy={(index === 0 && fetching) || (index === 1 && processing)}
              onClick={() =>
                onPick(stage.key === 'fetch' || picked === stage.key ? null : stage.key)
              }
            >
              <span className={styles.number} aria-hidden="true">
                {index + 1}
              </span>
              <span className={styles.name}>{stage.name}</span>
              <span key={counts[stage.key]} className={styles.count}>
                {counts[stage.key]}
              </span>
            </button>
            {index < STAGES.length - 1 && (
              <svg
                className={styles.arrow}
                data-moving={moving[index]}
                data-from={stage.key}
                viewBox="0 0 48 16"
                width="48"
                height="16"
                aria-hidden="true"
              >
                <path className={styles.line} d="M2 8h38" />
                <path className={styles.head} d="M34 2l9 6-9 6" />
              </svg>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
