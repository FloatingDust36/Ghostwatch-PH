import { useEffect } from 'react'
import styles from './Notice.module.css'

/** A short message at the bottom of the screen that goes away on its own. */
export function Notice({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(onDone, 6000)
    return () => clearTimeout(timer)
  }, [message, onDone])

  return (
    <div className={styles.region} role="status" aria-live="polite">
      {message && (
        <p className={styles.notice} key={message}>
          {message}
        </p>
      )}
    </div>
  )
}
