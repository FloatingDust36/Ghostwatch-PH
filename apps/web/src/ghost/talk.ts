import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * When Ghost speaks, and what it says (A21). Every line is fixed text written for the site; none
 * comes from an AI, and none says anything about a person or a project's worth.
 */
export interface Line {
  id: string
  text: string
  /** A question the line points to: clicking the line opens Ghost's panel and asks it. */
  question?: string
}

/** Questions a spoken line may point to (from the panel's own suggestions). */
export const SUGGESTED_QUESTIONS = [
  'What are the projects in Cebu?',
  'Which projects in Leyte are worth a closer look?',
  'How do I report a project?',
] as const

const TIPS: Line[] = [
  { id: 'tip-ask', text: 'Hi, I’m Ghost. Ask me about any project or place.' },
  { id: 'tip-language', text: 'You can ask me in English or Filipino.' },
  { id: 'tip-map', text: 'I can move the map and set filters for you. Just ask.' },
]
const QUESTION_LINES: Line[] = SUGGESTED_QUESTIONS.map((question, k) => ({
  id: `question-${k}`,
  text: `Try asking: “${question}”`,
  question,
}))
const WHEN_A_CARD_OPENS: Line = {
  id: 'card',
  text: 'Want this project explained? Ask me about it.',
}
const WHEN_FILTERED: Line = {
  id: 'filters',
  text: 'I can set filters like these for you. Just ask.',
}
const WHEN_IDLE: Line = QUESTION_LINES[1]!

/** The rules, in milliseconds. */
export const TALK = {
  /** The first line, after the map is shown. */
  firstAfter: 3000,
  /** How long each line stays before the next. */
  every: 12000,
  /** Without a click, key or scroll for this long, Ghost points to a question. */
  idleAfter: 30000,
} as const

/** What Ghost may react to. */
export interface Happenings {
  /** Ghost's panel is open: Ghost's button says nothing. */
  panelOpen: boolean
  /** A project's card is open. */
  cardOpen: boolean
  /** A filter is applied. */
  filtering: boolean
}

/**
 * Ghost's speech: the line it says now. While the panel is closed Ghost always has one up,
 * alternating a tip and a question to try; it answers a card opening, a filter, and a long quiet
 * at once; it holds its line while the pointer is on it. `putAway` is the visitor choosing to hear
 * no more this visit.
 */
export function useGhostTalk({ panelOpen, cardOpen, filtering }: Happenings) {
  const [line, setLine] = useState<Line | null>(null)
  const [quiet, setQuiet] = useState(false)
  const turn = useRef(0)
  const changedAt = useRef(0)
  const hover = useRef(false)
  const reacted = useRef(new Set<string>())
  const silent = panelOpen || quiet
  // Opening the panel (or asking for quiet) puts the line away: state adjusted while rendering.
  if (silent && line !== null) setLine(null)

  const say = useCallback((next: Line) => {
    changedAt.current = Date.now()
    setLine(next)
  }, [])

  // Alternating a tip and a question to try, one after the other, for as long as the page is open.
  useEffect(() => {
    if (silent) return
    const nextOfTheCycle = () => {
      const tip = turn.current % 2 === 0
      const pool = tip ? TIPS : QUESTION_LINES
      const next = pool[Math.floor(turn.current / 2) % pool.length]!
      turn.current += 1
      say(next)
    }
    changedAt.current = Date.now() // the count to the next line starts now
    const first = setTimeout(nextOfTheCycle, TALK.firstAfter)
    const tick = setInterval(() => {
      if (!hover.current && Date.now() - changedAt.current >= TALK.every) nextOfTheCycle()
    }, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(tick)
    }
  }, [silent, say])

  // Reactions, each once a visit, said at once.
  const react = useCallback(
    (key: string, next: Line) => {
      if (reacted.current.has(key) || silent || hover.current) return
      reacted.current.add(key)
      say(next)
    },
    [say, silent],
  )
  useEffect(() => {
    if (cardOpen) react('card', WHEN_A_CARD_OPENS)
  }, [cardOpen, react])
  useEffect(() => {
    if (filtering) react('filters', WHEN_FILTERED)
  }, [filtering, react])

  // A long quiet: a click, a key or a scroll starts the count again.
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>
    const wait = () => {
      clearTimeout(timeout)
      timeout = setTimeout(() => react('idle', WHEN_IDLE), TALK.idleAfter)
    }
    const events = ['pointerdown', 'keydown', 'wheel'] as const
    for (const name of events) window.addEventListener(name, wait, { passive: true })
    wait()
    return () => {
      clearTimeout(timeout)
      for (const name of events) window.removeEventListener(name, wait)
    }
  }, [react])

  const putAway = useCallback(() => setQuiet(true), [])
  const holding = useCallback((on: boolean) => {
    hover.current = on
  }, [])

  return { line, putAway, holding }
}
