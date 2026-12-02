import styles from './StageFilter.module.css'

/** The stages a fetched project is at in the list, after Fetch (every project in the list has been fetched). */
export type Stage = 'process' | 'review' | 'publish'

const CHOICES: { key: Stage | 'all'; name: string }[] = [
  { key: 'all', name: 'All' },
  { key: 'process', name: 'Process' },
  { key: 'review', name: 'Review' },
  { key: 'publish', name: 'Publish' },
]

/**
 * A filter beside the search box: All, or only the projects waiting at one stage (Process, Review,
 * Publish), each with how many are there. One is chosen at a time; pressing the chosen stage again
 * goes back to All. Each stage wears the colour of its button in the list. A ring turns on the
 * chip that work is going through now: All while the fetch runs, Process while a project is being
 * processed.
 */
export function StageFilter({
  counts,
  picked,
  onPick,
  fetching,
  processing,
  disabled = false,
}: {
  counts: Record<Stage | 'all', number>
  /** The stage the list is narrowed to, or null for all. */
  picked: Stage | null
  onPick: (stage: Stage | null) => void
  fetching: boolean
  processing: boolean
  /** Nothing to filter yet: the chips are shown but cannot be pressed. */
  disabled?: boolean
}) {
  return (
    <div role="group" aria-label="Show projects at a stage" className={styles.filter}>
      {CHOICES.map((choice) => {
        const chosen = (choice.key === 'all' && picked === null) || picked === choice.key
        const busy = (choice.key === 'all' && fetching) || (choice.key === 'process' && processing)
        return (
          <button
            key={choice.key}
            type="button"
            className={styles.chip}
            data-stage={choice.key}
            aria-pressed={chosen}
            disabled={disabled}
            onClick={() =>
              onPick(choice.key === 'all' || picked === choice.key ? null : choice.key)
            }
          >
            {busy && <span className={styles.ring} aria-hidden="true" />}
            <span>{choice.name}</span>
            <span key={counts[choice.key]} className={styles.count}>
              {counts[choice.key]}
            </span>
          </button>
        )
      })}
    </div>
  )
}
