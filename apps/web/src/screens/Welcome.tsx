import { motion } from 'motion/react'
import { useId, useState, type KeyboardEvent } from 'react'
import { Logo } from '../components/Logo'
import type { Places } from '../data'
import {
  searchMunicipalities,
  suggestedMunicipalities,
  type MunicipalityMatch,
} from '../map/municipalities'
import styles from './Welcome.module.css'

const spring = { type: 'spring', stiffness: 260, damping: 22 } as const

// Only focus the search box on devices with a mouse: on phones it would pop up the keyboard.
const focusOnOpen = () => window.matchMedia?.('(pointer: fine)').matches ?? false

/** First visit: "Where do you live?", then fly there. Skippable to the national view. */
export function Welcome({
  places,
  onPickMunicipality,
  onLocate,
  onSkip,
}: {
  places: Places
  onPickMunicipality: (municipality: MunicipalityMatch) => void
  /** Resolves once the map is heading to the person; rejects with a message to show. */
  onLocate: () => Promise<void>
  onSkip: () => void
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [locating, setLocating] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const matches = query.trim()
    ? searchMunicipalities(places, query)
    : suggestedMunicipalities(places)

  const locate = async () => {
    setLocating(true)
    setProblem(null)
    try {
      await onLocate()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
      setLocating(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (matches.length ? (a + step + matches.length) % matches.length : 0))
    } else if (event.key === 'Enter' && matches[active]) {
      event.preventDefault()
      onPickMunicipality(matches[active])
    }
  }

  return (
    <motion.div
      className={styles.backdrop}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.26 } }}
      onKeyDown={(event) => event.key === 'Escape' && onSkip()}
    >
      <motion.div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-lead`}
        initial={{ opacity: 0, y: 24, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: spring }}
        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.26, ease: 'easeIn' } }}
      >
        <Logo size={56} />
        <h1 id={`${id}-title`} className={styles.title}>
          Where do you live?
        </h1>
        <p id={`${id}-lead`} className={styles.lead}>
          We’ll show you the public infrastructure projects near you, and anything unusual in their
          records.
        </p>

        <button type="button" className={styles.locate} onClick={locate} disabled={locating}>
          <span className={styles.locateIcon} aria-hidden />
          {locating ? 'Finding you…' : 'Use my location'}
        </button>
        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}

        <div className={styles.search}>
          <input
            type="search"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={`${id}-matches`}
            aria-activedescendant={matches[active] ? `${id}-match-${active}` : undefined}
            aria-label="Search your city or municipality"
            placeholder="Or search your city or municipality"
            autoComplete="off"
            autoFocus={focusOnOpen()}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          {!query.trim() && <p className={styles.caption}>Or start from a city</p>}
          <ul
            id={`${id}-matches`}
            role="listbox"
            className={styles.matches}
            aria-label="Cities and municipalities"
          >
            {matches.map((match, k) => (
              <li
                key={match.index}
                id={`${id}-match-${k}`}
                role="option"
                aria-selected={k === active}
                className={styles.match}
                onMouseEnter={() => setActive(k)}
                onClick={() => onPickMunicipality(match)}
              >
                <strong>{match.name}</strong>
                <span>{match.province}</span>
              </li>
            ))}
          </ul>
          {query.trim() && matches.length === 0 && (
            <p className={styles.caption}>No city or municipality by that name.</p>
          )}
        </div>

        <button type="button" className={styles.skip} onClick={onSkip}>
          Skip and show the whole country
        </button>
      </motion.div>
    </motion.div>
  )
}
