import styles from './GhostCharacter.module.css'

/**
 * Ghost, the site's guide: a small ghost with a magnifying glass. It floats and blinks; while
 * `looking`, the glass sweeps from side to side. Still, with motion reduced (base.css).
 */
export function GhostCharacter({
  size = 40,
  looking = false,
}: {
  size?: number
  looking?: boolean
}) {
  return (
    <svg
      className={styles.ghost}
      data-looking={looking}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden
    >
      <g className={styles.float}>
        <path
          className={styles.body}
          d="M13 55V28a19 19 0 0 1 38 0v27l-6.3-4.4-6.4 4.4-6.3-4.4-6.3 4.4-6.4-4.4Z"
        />
        <g className={styles.eyes}>
          <ellipse cx="25" cy="27" rx="2.6" ry="3.4" />
          <ellipse cx="36" cy="27" rx="2.6" ry="3.4" />
        </g>
        <ellipse className={styles.cheek} cx="21.5" cy="33" rx="2.6" ry="1.5" />
        <ellipse className={styles.cheek} cx="39.5" cy="33" rx="2.6" ry="1.5" />
        <path className={styles.mouth} d="M28 34.5q2.5 2 5 0" />
        {/* The hand, and the magnifying glass it holds. */}
        <g className={styles.glass}>
          <path className={styles.handle} d="M47.5 44.5 55 52" />
          <circle className={styles.lens} cx="44" cy="40.5" r="7" />
          <path className={styles.glint} d="M40.3 38.6a4.4 4.4 0 0 1 3-3" />
          <ellipse className={styles.body} cx="49" cy="47" rx="3.4" ry="2.8" />
        </g>
      </g>
    </svg>
  )
}
