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
import { GhostCharacter } from '../components/GhostCharacter'

const SUGGESTIONS = [
  'What are the projects in Cebu?',
  'Which projects in Leyte are worth a closer look?',
  'Ano ang ibig sabihin ng “Worth a closer look”?',
  'How do I report a project?',
]
const WAKING_AFTER = 6000 // ms without an answer: the API may be waking up (Render's free plan)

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
      <GhostCharacter size={40} />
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

/** A small sign for each kind of step (24×24 paths, drawn in the line color). */
const STEP_ICONS: Record<string, string> = {
  find_place:
    'M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10Zm0-7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  area_summary: 'M5 20V11m5 9V5m5 15v-7m5 7V8',
  list_projects: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  search_projects: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm5-1.5L20 20',
  get_project: 'M7 3h7l4 4v14H7Zm7 0v4h4M10 12h5m-5 4h5',
  explain: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-11v6m0-9.5h.01',
  track_report: 'M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4Z',
  focus_place: 'M12 3v3m0 12v3M3 12h3m12 0h3M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  open_project: 'M4 5h16v14H4Zm0 4h16',
  set_filters: 'M4 5h16l-6 7.5V19l-4 2v-8.5Z',
  clear_filters: 'M4 5h16l-6 7.5V19l-4 2v-8.5ZM16 16l5 5m0-5-5 5',
  show_view: 'M4 5h16v14H4Zm6 0v14',
  show_whole_country:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  show_not_pinned: 'M12 21s-6-5.3-6-10a6 6 0 0 1 9.5-4.9M18 9.5c0 4.6-6 11.5-6 11.5M4 4l16 16',
  locate_me: 'M20 4 4 11l7 2 2 7Z',
  open_report_form: 'M4 20h4L19 9l-4-4L4 16Zm9-13 4 4',
}

function StepIcon({ tool, ok }: { tool: string; ok: boolean }) {
  return (
    <span className={styles.stepIcon} data-ok={ok} aria-hidden>
      <svg viewBox="0 0 24 24">
        <path d={ok ? (STEP_ICONS[tool] ?? 'M5 12.5l4.2 4.2L19 7') : 'M7 7l10 10M17 7 7 17'} />
      </svg>
    </span>
  )
}

/** One step: its sign and words; opened, what it found. */
function TrailStep({ step }: { step: GhostStepTaken }) {
  const time = step.ms !== undefined && step.ms >= 100 ? `${(step.ms / 1000).toFixed(1)} s` : null
  if (!step.details?.length) {
    return (
      <li className={styles.step} data-ok={step.ok}>
        <StepIcon tool={step.tool} ok={step.ok} />
        <span className={styles.stepLabel}>{step.label}</span>
        {time && <span className={styles.stepTime}>{time}</span>}
      </li>
    )
  }
  return (
    <li className={styles.step} data-ok={step.ok}>
      <details className={styles.stepDetails}>
        <summary>
          <StepIcon tool={step.tool} ok={step.ok} />
          <span className={styles.stepLabel}>{step.label}</span>
          {time && <span className={styles.stepTime}>{time}</span>}
          <svg className={styles.stepChevron} viewBox="0 0 24 24" aria-hidden>
            <path d="M9 6l6 6-6 6" />
          </svg>
        </summary>
        <ul className={styles.found}>
          {step.details.map((line, k) => (
            <li key={k}>{line}</li>
          ))}
        </ul>
      </details>
    </li>
  )
}

/**
 * The trail of what Ghost did: a line of steps, each with its sign, opening to show what it found.
 * While Ghost works and for the latest answer it is open; earlier answers fold it into one line.
 */
function Trail({ steps, open: startOpen }: { steps: GhostStepTaken[]; open: boolean }) {
  const [open, setOpen] = useState(startOpen)
  if (!steps.length) return null
  const total = steps.reduce((sum, s) => sum + (s.ms ?? 0), 0)
  const count = `${steps.length} step${steps.length === 1 ? '' : 's'}`
  return (
    <div className={styles.trail}>
      <button
        type="button"
        className={styles.trailToggle}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <GhostCharacter size={18} />
        Ghost took {count}
        {total >= 100 ? ` · ${(total / 1000).toFixed(1)} s` : ''}
        <svg className={styles.stepChevron} viewBox="0 0 24 24" aria-hidden>
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
      {open && (
        <ol className={styles.steps} aria-label="What Ghost did">
          {steps.map((step, k) => (
            <TrailStep key={k} step={step} />
          ))}
        </ol>
      )}
    </div>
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
          <GhostCharacter size={34} looking={!!running} />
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
            <div className={styles.hello}>
              <GhostCharacter size={64} />
              <p>Try asking, in any language:</p>
            </div>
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
            <Trail steps={turn.steps} open={k === conversation.turns.length - 1} />
            <div className={styles.reply}>
              <ReplyText text={turn.reply} />
            </div>
          </section>
        ))}

        {running && (
          <section className={styles.turn} aria-label="Ghost is answering">
            <p className={styles.question}>{running.question}</p>
            <Trail steps={running.steps} open />
            <p className={styles.thinking} role="status">
              <GhostCharacter size={40} looking />
              <span>
                {waking ? 'Ghost is waking up; this can take up to a minute…' : 'Ghost is looking…'}
              </span>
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
