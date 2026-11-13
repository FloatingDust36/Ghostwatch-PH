import { motion } from 'motion/react'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { GhostError } from '../api/ghost'
import {
  clearConversation,
  EMPTY,
  loadConversation,
  saveConversation,
  type Conversation,
} from '../ghost/conversation'
import { runTurn, type GhostStepTaken, type LoopDeps } from '../ghost/loop'
import styles from './GhostPanel.module.css'

const SUGGESTIONS = [
  'What are the projects in Cebu?',
  'Which projects in Leyte are worth a closer look?',
  'Ano ang ibig sabihin ng “Worth a closer look”?',
  'How do I report a project?',
]
const WAKING_AFTER = 6000 // ms without an answer: the API may be waking up (Render's free plan)

/** Ghost's little figure, drawn in the text color. */
function GhostIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M5 20V11a7 7 0 0 1 14 0v9l-2.3-1.6L14.3 20 12 18.4 9.7 20l-2.4-1.6Z" />
      <circle cx="9.5" cy="11" r="1.2" className={styles.eye} />
      <circle cx="14.5" cy="11" r="1.2" className={styles.eye} />
    </svg>
  )
}

/** The round button that opens Ghost (bottom right of the map, above the legend). */
export function GhostButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={styles.button}
      data-ghost-button
      aria-expanded={open}
      aria-label="Ask Ghost, the site's guide"
      onClick={onClick}
    >
      <GhostIcon />
    </button>
  )
}

/**
 * Ghost's replies, with the little formatting the models use: **bold** and "- " lists. Built as
 * React elements, never as HTML, so nothing in a reply can run.
 */
export function ReplyText({ text }: { text: string }) {
  const inline = (line: string) =>
    line
      .split(/(\*\*[^*]+\*\*)/g)
      .map((part, k) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={k}>{part.slice(2, -2)}</strong>
        ) : (
          <Fragment key={k}>{part}</Fragment>
        ),
      )
  const blocks: ReactNode[] = []
  let list: string[] = []
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length}>
          {list.map((item, k) => (
            <li key={k}>{inline(item)}</li>
          ))}
        </ul>,
      )
    }
    list = []
  }
  const lines = text.split('\n').map((raw) => raw.trim())
  for (let k = 0; k < lines.length; k++) {
    let line = lines[k]
    // A table the model wrote anyway: its header and rule are dropped, each row becomes an item.
    if (/^\|.*\|$/.test(line)) {
      if (/^\|[\s:|-]+\|$/.test(lines[k + 1] ?? '')) {
        k++ // the header row and its rule
        continue
      }
      if (/^\|[\s:|-]+\|$/.test(line)) continue
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim())
      line = `- ${cells[0]}: ${cells.slice(1).join(' · ')}`
    }
    line = line.replace(/^#{1,6}\s+(.*)$/, '**$1**') // a heading reads as a bold line
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/)
    if (item) {
      list.push(item[1])
      continue
    }
    flush()
    if (line) blocks.push(<p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <>{blocks}</>
}

function Steps({ steps }: { steps: GhostStepTaken[] }) {
  if (!steps.length) return null
  return (
    <ol className={styles.steps} aria-label="What Ghost did">
      {steps.map((step, k) => (
        <li key={k} data-ok={step.ok}>
          {step.label}
        </li>
      ))}
    </ol>
  )
}

/**
 * Ghost's chat panel (A18): the conversation, each answer's steps, suggested first questions, and
 * the privacy note. The page runs Ghost's loop; `deps` gives it the gateway and the map.
 */
export function GhostPanel({ deps, onClose }: { deps: LoopDeps; onClose: () => void }) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const [conversation, setConversation] = useState<Conversation>(loadConversation)
  const [question, setQuestion] = useState('')
  const [running, setRunning] = useState<{ question: string; steps: GhostStepTaken[] } | null>(null)
  const [waking, setWaking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])
  // In braces: newer browsers' scrollIntoView returns a promise, which an effect must not return.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [conversation, running, error])

  // Close on Escape, or on a click outside the panel and its button.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (!panel.current?.contains(target) && !target.closest('[data-ghost-button]')) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  const ask = async (text: string) => {
    const q = text.trim()
    if (!q || running) return
    setQuestion('')
    setError(null)
    setRunning({ question: q, steps: [] })
    const timer = setTimeout(() => setWaking(true), WAKING_AFTER)
    try {
      const { messages, turn } = await runTurn(conversation.messages, q, {
        ...deps,
        step: async (m, v) => {
          const answer = await deps.step(m, v)
          clearTimeout(timer)
          setWaking(false)
          return answer
        },
        onStep: (step) =>
          setRunning((current) => current && { ...current, steps: [...current.steps, step] }),
      })
      const next = { messages, turns: [...conversation.turns, turn] }
      setConversation(next)
      saveConversation(next)
    } catch (caught) {
      setError(
        caught instanceof GhostError
          ? caught.message
          : 'Ghost ran into a problem. Please try again.',
      )
      setQuestion(q) // nothing lost: the question goes back in the box
    } finally {
      clearTimeout(timer)
      setWaking(false)
      setRunning(null)
    }
  }

  const startOver = () => {
    clearConversation()
    setConversation(EMPTY)
    setError(null)
    input.current?.focus()
  }

  return (
    <motion.div
      ref={panel}
      className={styles.panel}
      role="dialog"
      aria-labelledby={`${id}-title`}
      initial={{ opacity: 0, scale: 0.94, y: 12 }}
      animate={{
        opacity: 1,
        scale: 1,
        y: 0,
        transition: { type: 'spring', stiffness: 380, damping: 28 },
      }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
    >
      <header className={styles.head}>
        <span className={styles.badge} aria-hidden>
          <GhostIcon />
        </span>
        <div className={styles.titles}>
          <h2 id={`${id}-title`}>Ghost</h2>
          <p>The site’s guide</p>
        </div>
        {conversation.turns.length > 0 && (
          <button type="button" className={styles.text} onClick={startOver} disabled={!!running}>
            New conversation
          </button>
        )}
        <button type="button" className={styles.close} aria-label="Close Ghost" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <div className={styles.body} aria-live="polite">
        <p className={styles.privacy}>
          Ghost looks things up in the map’s own data and moves the map for you. What you type is
          sent to free AI providers that neither keep nor train on it; this site keeps nothing.
          Please don’t type personal details. Red flags warrant a closer look; they are not findings
          of wrongdoing.
        </p>

        {conversation.turns.length === 0 && !running && (
          <div className={styles.suggestions}>
            <p>Try asking, in any language:</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className={styles.suggestion} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
        )}

        {conversation.turns.map((turn, k) => (
          <section key={k} className={styles.turn} aria-label={`Question ${k + 1}`}>
            <p className={styles.question}>{turn.question}</p>
            <Steps steps={turn.steps} />
            <div className={styles.reply}>
              <ReplyText text={turn.reply} />
            </div>
          </section>
        ))}

        {running && (
          <section className={styles.turn} aria-label="Ghost is answering">
            <p className={styles.question}>{running.question}</p>
            <Steps steps={running.steps} />
            <p className={styles.thinking} role="status">
              {waking ? 'Ghost is waking up; this can take up to a minute…' : 'Ghost is looking…'}
            </p>
          </section>
        )}

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div ref={end} />
      </div>

      <form
        className={styles.ask}
        onSubmit={(event) => {
          event.preventDefault()
          void ask(question)
        }}
      >
        <label htmlFor={`${id}-question`} className={styles.hidden}>
          Ask Ghost
        </label>
        <textarea
          id={`${id}-question`}
          ref={input}
          rows={2}
          maxLength={1000}
          value={question}
          placeholder="Ask Ghost about the projects, the map, or the site"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void ask(question)
            }
          }}
        />
        <button type="submit" className={styles.send} disabled={!question.trim() || !!running}>
          Ask
        </button>
      </form>
    </motion.div>
  )
}
