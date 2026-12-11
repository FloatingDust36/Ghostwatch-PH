import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import styles from './Notice.module.css'

/** How long a message stays before it goes away on its own. */
const SHOWN_MS = 6000

/** One stack at the bottom of the screen, shared, so two messages never cover each other. */
function stack(): HTMLElement {
  const found = document.getElementById('notices')
  if (found) return found
  const made = document.createElement('div')
  made.id = 'notices'
  made.className = styles.stack!
  made.setAttribute('aria-live', 'polite')
  document.body.append(made)
  return made
}

/**
 * A pop-up message (a toast): what just happened, over the page, gone on its own or when closed.
 * For things that ask nothing of the reader; an error stays beside what failed instead.
 */
export function Notice({ message, onDone }: { message: string | null; onDone: () => void }) {
  const [host] = useState(stack)
  // The latest onDone, so a screen that redraws often doesn't restart the clock.
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => done.current(), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [message])

  if (!message) return null
  return createPortal(
    <div className={styles.notice} role="status" key={message}>
      <p>{message}</p>
      <button type="button" aria-label="Dismiss" onClick={() => done.current()}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>,
    host,
  )
}
