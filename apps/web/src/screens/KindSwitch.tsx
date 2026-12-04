import { KINDS, type Kind } from './kinds'
import { GhostIcon, PersonIcon } from './PostParts'
import styles from './KindSwitch.module.css'

/** The switch between the kinds, each with how many, in its own colour when shown. */
export function KindSwitch({
  kind,
  counts,
  onKind,
  stacked = false,
}: {
  kind: Kind
  counts: Record<Kind, number>
  onKind: (kind: Kind) => void
  /** One under the other (a side column, on a wide window). */
  stacked?: boolean
}) {
  return (
    <div className={styles.kinds} data-stacked={stacked} role="group" aria-label="Kind of report">
      {KINDS.map((k) => (
        <button
          key={k.key}
          type="button"
          data-kind={k.key}
          aria-pressed={kind === k.key}
          onClick={() => onKind(k.key)}
        >
          {k.key === 'citizen' ? <PersonIcon /> : <GhostIcon />}
          {k.name}
          <span>{counts[k.key].toLocaleString('en-PH')}</span>
        </button>
      ))}
    </div>
  )
}
