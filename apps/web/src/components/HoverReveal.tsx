import { useEffect, useRef } from 'react'
import ghostBuilding from '../assets/home/building-ghost.webp'
import wholeBuilding from '../assets/home/building-whole.webp'
import magnifier from '../assets/home/magnifier.webp'
import styles from './HoverReveal.module.css'

const matches = (query: string) =>
  typeof window.matchMedia === 'function' && window.matchMedia(query).matches

/** The lens is 8% of the width, between 84 and 132 px. */
const lensRadius = (width: number) => Math.min(Math.max(width * 0.08, 84), 132)

/**
 * The magnifying glass picture (a gold brass glass cut from its background, the glass itself see
 * through): its size, and where the middle and the radius of its glass are, in its own pixels.
 */
const GLASS = { width: 853, height: 1081, cx: 337, cy: 341.8, r: 275.3 }

/** The glass is drawn this much smaller than the hole it frames, so its rim hides the hole's edge. */
const TUCK = 0.97

/**
 * The home page's background: a perfect public building, seen through Ghost's magnifying glass.
 * Two matched pictures; the hollow one, the project that isn't really there, shows only inside a
 * round lens, framed by a gold magnifying glass, that follows the mouse with a little lag. With no mouse
 * (a phone, or the pointer outside the window) the lens drifts across the picture by itself; with
 * reduced motion it stays still and only follows the mouse, without lag. Decorative: hidden from
 * assistive technology, and it never takes a click.
 */
export function HoverReveal() {
  const root = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const box = root.current
    const layer = ghost.current
    const glass = frame.current
    if (!box || !layer || !glass) return

    const still = matches('(prefers-reduced-motion: reduce)')
    let pointer: { x: number; y: number } | null = null // the mouse, in window coordinates
    const lens = { x: 0, y: 0, r: 0 }
    let placed = false
    let loopId = 0
    let last = 0
    let onScreen = true

    /** Where the lens is heading, in the picture's own coordinates. */
    const target = (now: number, rect: DOMRect) => {
      if (pointer) return { x: pointer.x - rect.left, y: pointer.y - rect.top }
      if (still) return { x: rect.width * 0.64, y: rect.height * 0.5 }
      const t = now / 1000
      return {
        x: rect.width * (0.5 + 0.3 * Math.sin(t * 0.23)),
        y: rect.height * (0.5 + 0.18 * Math.sin(t * 0.31 + 1)),
      }
    }

    const draw = (now: number) => {
      const rect = box.getBoundingClientRect()
      const goal = target(now, rect)
      const dt = Math.min(now - last, 60)
      last = now
      // Ease toward the mouse; with reduced motion, no lag.
      const ease = still ? 1 : 1 - Math.exp(-dt / 120)
      const radius = lensRadius(rect.width) * (pointer ? 1 : 0.8)
      if (!placed) {
        lens.x = goal.x
        lens.y = goal.y
        placed = true
      }
      lens.x += (goal.x - lens.x) * ease
      lens.y += (goal.y - lens.y) * ease
      lens.r += (radius - lens.r) * ease
      if (lens.r < 1) {
        layer.style.clipPath = 'inset(100%)'
        glass.style.display = 'none'
        return
      }
      const r = lens.r
      layer.style.clipPath = `circle(${r.toFixed(1)}px at ${lens.x.toFixed(1)}px ${lens.y.toFixed(1)}px)`
      // The glass picture is sized so its glass is just inside the hole, and moved to the hole.
      const scale = (r * TUCK) / GLASS.r
      glass.style.display = ''
      glass.style.width = `${(GLASS.width * scale).toFixed(1)}px`
      glass.style.height = `${(GLASS.height * scale).toFixed(1)}px`
      glass.style.transform = `translate(${(lens.x - GLASS.cx * scale).toFixed(1)}px, ${(lens.y - GLASS.cy * scale).toFixed(1)}px)`
    }

    const loop = (now: number) => {
      draw(now)
      loopId = requestAnimationFrame(loop)
    }
    const start = () => {
      if (still || loopId || !onScreen) return
      last = performance.now()
      loopId = requestAnimationFrame(loop)
    }
    const stop = () => {
      cancelAnimationFrame(loopId)
      loopId = 0
    }

    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return // a finger scrolls; the lens drifts instead
      pointer = { x: event.clientX, y: event.clientY }
      if (still) draw(performance.now())
    }
    const leave = () => {
      pointer = null
      if (still) draw(performance.now())
    }
    const resize = () => draw(performance.now())

    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    window.addEventListener('resize', resize)
    // No work while the page has scrolled past the picture.
    const watcher =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(([entry]) => {
            onScreen = entry.isIntersecting
            if (onScreen) start()
            else stop()
          })
        : undefined
    watcher?.observe(box)

    draw(performance.now())
    start()
    return () => {
      stop()
      watcher?.disconnect()
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return (
    <div ref={root} className={styles.reveal} data-backdrop data-testid="hover-reveal" aria-hidden>
      <div className={styles.layer}>
        <img src={wholeBuilding} alt="" decoding="async" />
      </div>
      <div ref={ghost} className={`${styles.layer} ${styles.ghost}`}>
        <img src={ghostBuilding} alt="" decoding="async" />
      </div>
      <div className={styles.scrim} />
      <div className={styles.glassLayer}>
        <img
          ref={frame}
          className={styles.glass}
          src={magnifier}
          alt=""
          decoding="async"
          style={{ display: 'none' }}
        />
      </div>
    </div>
  )
}
