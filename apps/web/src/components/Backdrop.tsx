import { useId } from 'react'
import styles from './Backdrop.module.css'

/** The flag's sun: a disc and eight rays, each a long ray between two short ones (viewBox ±100). */
const SUN_RAYS = Array.from({ length: 8 }, (_, k) => {
  const base = (k * Math.PI) / 4
  return (
    [
      [0, 2.35, 0.09],
      [-0.2, 1.75, 0.06],
      [0.2, 1.75, 0.06],
    ] as const
  ).map(([off, len, half]) => {
    const r = 38
    const a = base + off
    const point = (angle: number, dist: number) =>
      `${(Math.cos(angle) * dist).toFixed(1)},${(Math.sin(angle) * dist).toFixed(1)}`
    return `${point(a - half, r * 1.12)} ${point(a, r * len)} ${point(a + half, r * 1.12)}`
  })
}).flat()

/** One tile of point-up hexagons, the map's shape: side 22, so 38.1 wide and 66 tall. */
const HEX_SIDE = 22
const HEX_W = Math.sqrt(3) * HEX_SIDE
const HEX_PATH = [
  [HEX_W / 2, HEX_SIDE],
  [0, 2.5 * HEX_SIDE],
  [HEX_W, 2.5 * HEX_SIDE],
  [0, -0.5 * HEX_SIDE],
  [HEX_W, -0.5 * HEX_SIDE],
]
  .map(([cx, cy]) => {
    const pts = Array.from({ length: 6 }, (_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI) / 3
      return `${(cx + HEX_SIDE * Math.cos(a)).toFixed(2)},${(cy + HEX_SIDE * Math.sin(a)).toFixed(2)}`
    })
    return `M${pts.join('L')}Z`
  })
  .join('')

/**
 * The night watch behind the pages outside the map (as in the deck): a glow from above, the logo's
 * gold beam searching slowly, the flag's sun, and a band of the map's hexagons. Decorative only;
 * its colors come from the theme's tokens.
 */
export function Backdrop() {
  const pattern = `hexes-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  return (
    <div className={styles.backdrop} data-backdrop aria-hidden>
      <div className={styles.glow} />
      <div className={styles.beam} />
      <svg className={styles.sun} viewBox="-100 -100 200 200">
        <circle r="38" />
        {SUN_RAYS.map((points, k) => (
          <polygon key={k} points={points} />
        ))}
      </svg>
      <svg className={styles.hexes}>
        <defs>
          <pattern id={pattern} width={HEX_W} height={3 * HEX_SIDE} patternUnits="userSpaceOnUse">
            <path d={HEX_PATH} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pattern})`} />
      </svg>
    </div>
  )
}
