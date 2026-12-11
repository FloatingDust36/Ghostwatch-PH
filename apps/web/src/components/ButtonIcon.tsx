import styles from './ButtonIcon.module.css'

const ICONS = {
  map: (
    <>
      <path d="M9 4 3 6.2V20l6-2.2 6 2.2 6-2.2V4l-6 2.2L9 4Z" />
      <path d="M9 4v13.8M15 6.2V20" />
    </>
  ),
  table: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M3 10h18M3 14.8h18M9.5 10v9.5" />
    </>
  ),
  /** Speaking up: a report. */
  report: (
    <>
      <path d="M4 10v4a1 1 0 0 0 1 1h2.5l8.5 4V5L7.5 9H5a1 1 0 0 0-1 1Z" />
      <path d="M19 9.5a3.5 3.5 0 0 1 0 5M8 15l1.3 5" />
    </>
  ),
  /** What people said: the published reports. */
  reports: (
    <>
      <path d="M4 5.5h16v11H10l-6 3.8V5.5Z" />
      <path d="M8 9.5h8M8 12.8h5" />
    </>
  ),
  /** Looking something up: tracking a report. */
  track: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </>
  ),
  /** Watching: the watchers. */
  watcher: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  /** Protecting: what is kept private. */
  shield: <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6L12 3Z" />,
  send: <path d="M21 3 10 14M21 3l-6.5 18-4.5-7-7-4.5L21 3Z" />,
  pin: (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
} as const

export type ButtonIconName = keyof typeof ICONS

/** The small picture before a button's words. Decoration only: the words name the button. */
export function ButtonIcon({ name }: { name: ButtonIconName }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden>
      {ICONS[name]}
    </svg>
  )
}
