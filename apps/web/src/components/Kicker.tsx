import page from './Page.module.css'

/** The small words over a title, Filipino first, then English (as in the deck). */
export function Kicker({ fil, eng, className }: { fil: string; eng: string; className?: string }) {
  return (
    <p className={className ? `${page.kicker} ${className}` : page.kicker}>
      <span lang="fil">{fil}</span> · {eng}
    </p>
  )
}
