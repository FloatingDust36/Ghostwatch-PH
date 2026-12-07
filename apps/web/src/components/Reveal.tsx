import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import styles from './Reveal.module.css'

const matches = (query: string) =>
  typeof window.matchMedia === 'function' && window.matchMedia(query).matches

/** Nothing to wait for: reduced motion, or a browser that cannot tell what is on screen. */
const showAtOnce = () =>
  typeof IntersectionObserver !== 'function' || matches('(prefers-reduced-motion: reduce)')

/**
 * Lets what is inside rise into place the first time it scrolls into view, after `delay`
 * milliseconds (so a row of them can arrive one after another). With reduced motion, or where the
 * browser cannot tell what is on screen, it is simply there.
 */
export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode
  delay?: number
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(showAtOnce)

  useEffect(() => {
    const element = box.current
    if (!element || shown) return
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setShown(true)
        watcher.disconnect()
      },
      { threshold: 0.15, rootMargin: '0px 0px -6% 0px' },
    )
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [shown])

  return (
    <div
      ref={box}
      className={className ? `${styles.reveal} ${className}` : styles.reveal}
      data-shown={shown}
      style={{ '--delay': `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  )
}
