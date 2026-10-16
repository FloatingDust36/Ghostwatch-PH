import type { ReactNode } from 'react'
import { Logo } from './Logo'
import styles from './TopBar.module.css'

export function TopBar({
  mock,
  search,
  children,
}: {
  mock: boolean
  search?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <Logo size={32} label="GhostWatch" />
        <span className={styles.word} aria-hidden>
          <span className={styles.ghost}>Ghost</span>Watch
        </span>
        {mock && (
          <span className={styles.tag} title="Fictional projects for development; not real data">
            Mock data
          </span>
        )}
      </div>
      {search && <div className={styles.search}>{search}</div>}
      <div className={styles.actions}>{children}</div>
    </header>
  )
}
