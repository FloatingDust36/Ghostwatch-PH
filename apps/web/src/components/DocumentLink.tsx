import type { ReactNode } from 'react'
import styles from './DocumentLink.module.css'

/** A public document, opened in a new tab: a link that looks and presses like a button. */
export function DocumentLink({
  href,
  children = 'Open the Document',
}: {
  href: string
  children?: ReactNode
}) {
  return (
    <a className={styles.button} href={href} target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M3.5 1.5H9L12.5 5v9.5h-9zM9 1.5V5h3.5M6 8.5h4M6 11h4" />
      </svg>
      {children}
    </a>
  )
}
