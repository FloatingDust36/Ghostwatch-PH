import type { ReactNode } from 'react'
import type { PublicData } from '../data'
import { pesoShort } from '../format/record'
import styles from './Posts.module.css'

export function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" strokeLinecap="round" />
    </svg>
  )
}

export function GhostIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M5 21V11a7 7 0 0 1 14 0v10l-2.5-2-2.3 2-2.2-2-2.2 2-2.3-2Z" strokeLinejoin="round" />
      <path d="M9.5 11v.5M14.5 11v.5" strokeLinecap="round" strokeWidth="2.5" />
    </svg>
  )
}

/** The head of a post: who it is by, where and when, and anything said at its right. */
export function PostHead({
  by,
  processing = false,
  line,
  children,
}: {
  by: string
  processing?: boolean
  line: string
  children?: ReactNode
}) {
  return (
    <header className={styles.head}>
      <span className={styles.avatar} data-processing={processing}>
        {processing ? <GhostIcon /> : <PersonIcon />}
      </span>
      <div>
        <strong>{by}</strong>
        <span>{line}</span>
      </div>
      {children}
    </header>
  )
}

/** The project a post is about, as a link's preview: pressing it opens the project's card. */
export function ProjectPreview({
  data,
  contractId,
  index,
  description,
  onOpen,
}: {
  data: PublicData
  contractId: string
  /** Its position in the map's data (undefined when the map doesn't have it). */
  index: number | undefined
  description: string | null
  onOpen: (index: number) => void
}) {
  if (index === undefined) return <p className={styles.unknown}>Project {contractId}</p>
  const { projects, manifest } = data
  const facts = [
    contractId,
    manifest.lookups.bands[projects.band[index]],
    pesoShort(projects.award[index]),
    manifest.lookups.statuses[projects.status[index]],
  ]
  return (
    <button type="button" className={styles.project} onClick={() => onOpen(index)}>
      <i data-band={projects.band[index]} aria-hidden />
      <span>
        <strong>{description}</strong>
        <small>{facts.filter(Boolean).join(' · ')}</small>
      </span>
    </button>
  )
}
