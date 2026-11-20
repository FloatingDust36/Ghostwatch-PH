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
import { Busy } from '../components/Busy'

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

/** The round button that opens Ghost (bottom right of the map). */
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
 * The inline marks models write: ***bold italic***, **bold** (or __bold__), *italic* (or
 * _italic_), `code`, and [links](…) (shown as their words: a reply's links aren't followed).
 */
const INLINE =
  /(\*\*\*[^*\n]+?\*\*\*|\*\*[^\n]+?\*\*|__[^_\n]+?__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]*\)|(?<![\w*])\*(?![\s*])[^*\n]*?[^\s*]\*(?![\w*])|(?<![\w_])_(?![\s_])[^_\n]*?[^\s_]_(?![\w_]))/g

/** A run of text with its marks as elements; any stray asterisks left over are dropped. */
function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, k) => {
    if (k % 2 === 0)
      return (
        <Fragment key={k}>{part.replace(/\*{2,}|(?<!\S)\*(?=\S)|(?<=\S)\*(?!\S)/g, '')}</Fragment>
      )
    if (part.startsWith('***')) {
      return (
        <strong key={k}>
          <em>{inline(part.slice(3, -3))}</em>
        </strong>
      )
    }
    if (part.startsWith('**') || part.startsWith('__')) {
      return <strong key={k}>{inline(part.slice(2, -2))}</strong>
    }
    if (part.startsWith('`')) return <code key={k}>{part.slice(1, -1)}</code>
    if (part.startsWith('['))
      return <Fragment key={k}>{inline(part.slice(1, part.indexOf('](')))}</Fragment>
    return <em key={k}>{inline(part.slice(1, -1))}</em>
  })
}

/**
 * Ghost's replies, with the formatting the models use: paragraphs, bulleted and numbered lists,
 * headings (as bold lines), tables (as lists), and the inline marks above. Built as React
 * elements, never as HTML, so nothing in a reply can run.
 */
export function ReplyText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: { numbered: boolean; items: string[] } | null = null
  const flush = () => {
    if (list) {
      const items = list.items.map((item, k) => <li key={k}>{inline(item)}</li>)
      blocks.push(
        list.numbered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>,
      )
    }
    list = null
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
    if (/^([-*_])(\s*\1){2,}$/.test(line)) continue // a rule between sections
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*$/) // a heading reads as a bold line
    if (heading) {
      flush()
      blocks.push(
        <p key={blocks.length}>
          <strong>{inline(heading[1])}</strong>
        </p>,
      )
      continue
    }
    const bullet = line.match(/^[-*•+]\s+(.*)$/)
    const numbered = line.match(/^\d+[.)]\s+(.*)$/)
    const item = bullet ?? numbered
    if (item) {
      if (list && list.numbered !== !!numbered) flush()
      list ??= { numbered: !!numbered, items: [] }
      list.items.push(item[1])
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
              {waking ? (
                <Busy>Ghost is waking up; this can take up to a minute…</Busy>
              ) : (
                <Busy>Ghost is looking…</Busy>
              )}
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
