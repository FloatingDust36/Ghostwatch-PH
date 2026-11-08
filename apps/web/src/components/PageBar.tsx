import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { Theme } from '../theme/theme'
import { Logo } from './Logo'
import styles from './Page.module.css'
import { ThemeToggle } from './ThemeToggle'

/** The top bar of the pages outside the map: the brand (back home), any actions, the theme. */
export function PageBar({
  theme,
  onToggleTheme,
  children,
}: {
  theme: Theme
  onToggleTheme: () => void
  children?: ReactNode
}) {
  return (
    <header className={styles.bar}>
      <Link to="/" className={styles.brand} aria-label="GhostWatch PH home">
        <Logo size={32} />
        <span className={styles.word} aria-hidden>
          <span className={styles.ghost}>Ghost</span>Watch PH
        </span>
      </Link>
      <span className={styles.actions}>
        {children}
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </span>
    </header>
  )
}
