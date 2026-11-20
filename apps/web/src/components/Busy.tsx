import type { ReactNode } from 'react'
import styles from './Busy.module.css'

/** A small turning ring, in the text's color: something is under way. */
export function Spinner() {
  return <span className={styles.spinner} aria-hidden />
}

/**
 * Words for something under way ("Finding you…"), with the ring before them and a slow light
 * passing over them. Inside a button it takes the button's color; on its own, give the container
 * `aria-busy` or a status role so screen readers hear it.
 */
export function Busy({ children }: { children: ReactNode }) {
  return (
    <span className={styles.busy}>
      <Spinner />
      <span className={styles.words}>{children}</span>
    </span>
  )
}
