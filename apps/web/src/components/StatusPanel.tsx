import type { ReactNode } from 'react'
import { Logo } from './Logo'
import styles from './StatusPanel.module.css'

/** A centered panel for whole-screen states: loading, or something that could not load. */
export function StatusPanel({
  title,
  busy = false,
  action,
  children,
}: {
  title: string
  busy?: boolean
  action?: { label: string; onClick: () => void }
  children?: ReactNode
}) {
  return (
    <div className={styles.screen} role={busy ? 'status' : 'alert'} aria-busy={busy}>
      <div className={styles.panel}>
        <div className={busy ? styles.pulse : undefined}>
          <Logo size={56} />
        </div>
        <h1 className={styles.title}>{title}</h1>
        {children}
        {action && (
          <button type="button" className={styles.action} onClick={action.onClick}>
            {action.label}
          </button>
        )}
      </div>
    </div>
  )
}
