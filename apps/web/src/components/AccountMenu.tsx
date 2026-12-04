import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import styles from './AccountMenu.module.css'

/**
 * The signed-in watcher's menu (ADR 0037): a round button with their initial opens their role,
 * the email they're signed in as, Change password, and Sign out. Keyboard: Enter or the arrow
 * keys open it, arrows move between items, Escape closes it.
 */
export function AccountMenu({
  email,
  role,
  onChangePassword,
  onSignOut,
}: {
  email: string
  /** "Administrator" or "Reviewer"; null while it loads. */
  role: string | null
  onChangePassword: () => void
  onSignOut: () => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const items = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (!open) return
    items.current[0]?.focus()
    const onPointer = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    return () => window.removeEventListener('pointerdown', onPointer)
  }, [open])

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  const onMenuKey = (event: KeyboardEvent) => {
    const list = items.current.filter((item): item is HTMLButtonElement => item !== null)
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      list[(at + step + list.length) % list.length]?.focus()
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }
  const choose = (action: () => void) => {
    setOpen(false)
    action()
  }

  return (
    <div className={styles.account} ref={box}>
      {role && (
        <span className={styles.chip} data-role={role}>
          {role}
        </span>
      )}
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-label={`Account: ${role ?? 'watcher'}, signed in as ${email}`}
        data-testid="signed-in-as"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span aria-hidden>{email.trim().charAt(0).toUpperCase() || '?'}</span>
      </button>
      {open && (
        <div
          id={`${id}-menu`}
          className={styles.menu}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKey}
        >
          <div className={styles.who}>
            <p className={styles.role}>{role ?? 'Watcher'}</p>
            <p className={styles.email}>
              Signed in as <strong>{email}</strong>
            </p>
          </div>
          <button
            ref={(el) => {
              items.current[0] = el
            }}
            type="button"
            role="menuitem"
            className={styles.item}
            onClick={() => choose(onChangePassword)}
          >
            Change Password
          </button>
          <button
            ref={(el) => {
              items.current[1] = el
            }}
            type="button"
            role="menuitem"
            className={styles.item}
            onClick={() => choose(onSignOut)}
          >
            Sign Out
          </button>
        </div>
      )}
    </div>
  )
}
