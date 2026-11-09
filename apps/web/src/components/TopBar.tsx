import type { ReactNode } from 'react'
import { Logo } from './Logo'
import styles from './TopBar.module.css'

/**
 * The map's top bar: the brand, the search, the actions, and `end` (the theme toggle) last. On
 * phones it takes two rows: brand, search, and `end` on top, the actions under them.
 */
export function TopBar({
  search,
  end,
  children,
}: {
  search?: ReactNode
  end?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <Logo size={32} label="GhostWatch" />
        <span className={styles.word} aria-hidden>
          <span className={styles.ghost}>Ghost</span>Watch
        </span>
      </div>
      {search && <div className={styles.search}>{search}</div>}
      <div className={styles.actions}>{children}</div>
      {end && <div className={styles.end}>{end}</div>}
    </header>
  )
}
