import ghostPicture from '../assets/ghost.png'
import styles from './GhostCharacter.module.css'

/** The picture's own size, so the overlays below sit on the same points as the artwork. */
const WIDTH = 371
const HEIGHT = 512
/** Where the eyes and the lens are in the picture. */
const LEFT_EYE = { x: 144, y: 214, rx: 29, ry: 31, patch: 'ghost-patch-body' }
const RIGHT_EYE = { x: 235, y: 217, rx: 26, ry: 26, patch: 'ghost-patch-lens' }
const LENS = { x: 250, y: 230, r: 62 }

/**
 * Ghost, the site's guide: the detective ghost of the logo, drawn from the logo's own artwork and
 * brought to life with small movements (A20). It floats and sways, blinks now and then, and lets a
 * glint cross the lens. While `looking`, it rocks side to side, the lens glows and the glint sweeps
 * quickly. When `greeting`, it bows once, tipping its hat. While `talking`, it hops a little. With motion reduced (base.css) it stands
 * still.
 */
export function GhostCharacter({
  size = 40,
  looking = false,
  greeting = false,
  talking = false,
}: {
  size?: number
  looking?: boolean
  greeting?: boolean
  talking?: boolean
}) {
  return (
    <span
      className={styles.ghost}
      style={{ width: size, height: size }}
      data-talking={talking}
      aria-hidden
    >
      <span className={styles.float}>
        <span className={styles.sway} data-looking={looking} data-greeting={greeting}>
          <img className={styles.picture} src={ghostPicture} alt="" draggable={false} />
          <svg className={styles.overlay} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
            <defs>
              <radialGradient id="ghost-patch-body">
                <stop offset="0.75" stopColor="#fefef8" />
                <stop offset="1" stopColor="#fefef8" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="ghost-patch-lens">
                <stop offset="0.75" stopColor="#fdf4bd" />
                <stop offset="1" stopColor="#fdf4bd" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="ghost-glow">
                <stop offset="0" stopColor="#fff6c8" stopOpacity="0.95" />
                <stop offset="1" stopColor="#ffd45a" stopOpacity="0" />
              </radialGradient>
              <clipPath id="ghost-lens">
                <circle cx={LENS.x} cy={LENS.y} r={LENS.r} />
              </clipPath>
            </defs>
            <g className={styles.glow} clipPath="url(#ghost-lens)">
              <circle cx={LENS.x} cy={LENS.y} r={LENS.r} fill="url(#ghost-glow)" />
            </g>
            <g clipPath="url(#ghost-lens)">
              <path
                className={styles.glint}
                d={`M${LENS.x - 18} ${LENS.y - 90} l26 0 l-34 180 l-26 0 Z`}
              />
            </g>
            <g className={styles.lids}>
              {[LEFT_EYE, RIGHT_EYE].map((eye) => (
                <g key={eye.x}>
                  <ellipse
                    cx={eye.x}
                    cy={eye.y}
                    rx={eye.rx + 4}
                    ry={eye.ry + 4}
                    fill={`url(#${eye.patch})`}
                  />
                  <path
                    className={styles.lash}
                    d={`M${eye.x - eye.rx * 0.8} ${eye.y} q${eye.rx * 0.8} ${eye.ry * 0.6} ${eye.rx * 1.6} 0`}
                  />
                </g>
              ))}
            </g>
          </svg>
        </span>
      </span>
    </span>
  )
}
