import { pesoShort } from '../format/record'
import type { Comparison, Summary } from '../state/areaSummary'
import styles from './PlaceCard.module.css'

const number = new Intl.NumberFormat('en-PH')
const oneDecimal = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 })

/**
 * The place card (A13 spec item 6, ADR 0040): the place the view is about, loud and civic. Its
 * projects (proyekto), their pesos (sa kontrata), how its red flags compare with the country (the
 * same comparison the hex-bins' colors show, in words), how many are worth a closer look, and two
 * things to do: report what you see here, or see these projects. Not a live region: it changes
 * with every move, and announcing each change would be noise.
 */
export function PlaceCard({
  name,
  parent,
  summary,
  compared,
  filtering,
  onShowUnpinned,
  onReport,
  onSeeProjects,
}: {
  name: string
  /** The place it is in ("Metro Manila", "Cebu City, Cebu"), or none for the country. */
  parent?: string | null
  summary: Summary
  /** Its red flags against the country's; none for the country itself or an empty place. */
  compared: Comparison | null
  filtering: boolean
  onShowUnpinned: () => void
  onReport: () => void
  onSeeProjects: () => void
}) {
  const none = summary.projects === 0
  const level =
    compared?.words === 'much higher than usual'
      ? 2
      : compared?.words === 'higher than usual'
        ? 1
        : 0
  return (
    <section className={styles.card} data-testid="area-summary" aria-label={`About ${name}`}>
      {parent && <p className={styles.parent}>{parent}</p>}
      <h2 className={styles.name}>{name}</h2>
      {none ? (
        <p className={styles.empty}>No {filtering ? 'matching ' : ''}projects here.</p>
      ) : (
        <>
          <p className={styles.count}>
            <strong>{number.format(summary.projects)}</strong>
            <span lang="fil">proyekto</span>
            <span className={styles.gloss}>
              {filtering ? 'matching projects' : summary.projects === 1 ? 'project' : 'projects'}
            </span>
          </p>
          <ul className={styles.facts}>
            <li>
              <strong>{pesoShort(summary.contracts)}</strong> <span lang="fil">sa kontrata</span>
            </li>
            {compared && (
              <li>
                Red flags:{' '}
                <strong className={styles.ratio} data-level={level}>
                  {oneDecimal.format(compared.ratio)}× the usual rate
                </strong>{' '}
                <span className={styles.words}>({compared.words})</span>
              </li>
            )}
            <li>
              <strong className={styles.closer} data-some={summary.flagged > 0}>
                {number.format(summary.flagged)}
              </strong>{' '}
              worth a closer look
            </li>
            {summary.unpinned.length > 0 && (
              <li>
                <button type="button" className={styles.link} onClick={onShowUnpinned}>
                  {number.format(summary.unpinned.length)} not pinned
                </button>
              </li>
            )}
          </ul>
        </>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={onReport}>
          Report what you see here
        </button>
        {!none && (
          <button type="button" className={styles.secondary} onClick={onSeeProjects}>
            See these projects
          </button>
        )}
      </div>
    </section>
  )
}
