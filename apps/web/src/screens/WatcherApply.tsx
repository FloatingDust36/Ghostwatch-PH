import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  ApplicationError,
  checkApplication,
  sendApplication,
  type NewApplication,
  type TrackedApplication,
} from '../api/watchers'
import { Backdrop } from '../components/Backdrop'
import { Busy } from '../components/Busy'
import { ButtonIcon } from '../components/ButtonIcon'
import { Notice } from '../components/Notice'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { shortDate } from '../format/timeline'
import { useTheme } from '../theme/useTheme'
import tone from '../styles/tone.module.css'
import form from './ReportScreen.module.css'
import styles from './WatcherApply.module.css'

/** The browser keeps the code, so coming back shows the status without typing it. */
const SAVED = 'gw-watcher-application'
const MIN_REASON = 20
const MAX_REASON = 1000
const EMPTY: NewApplication = { name: '', email: '', place: '', reason: '' }

function savedCode(): string {
  try {
    return localStorage.getItem(SAVED) ?? ''
  } catch {
    return ''
  }
}

function keep(code: string) {
  try {
    localStorage.setItem(SAVED, code)
  } catch {
    // Blocked storage: the code is still shown to save by hand.
  }
}

/** What's missing from the form, in the order of its fields, or null when it's ready. */
function missing({ name, email, place, reason }: NewApplication): string | null {
  if (name.trim().length < 2) return 'Write your name.'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return 'Write your email address.'
  if (place.trim().length < 2) return 'Write your city or municipality.'
  if (reason.trim().length < MIN_REASON) {
    return `Say why you want to help, in at least ${MIN_REASON} characters.`
  }
  return null
}

/**
 * Becoming a watcher (A23, ADR 0091): what a watcher does, the application, and its status by
 * code. Watchers who already have an account sign in from here.
 */
export function WatcherApply() {
  const { theme, toggle } = useTheme()
  const [code, setCode] = useState(savedCode)
  const [justSent, setJustSent] = useState(false)

  const sent = (newCode: string) => {
    keep(newCode)
    setCode(newCode)
    setJustSent(true)
  }

  return (
    <div className={page.page}>
      <Backdrop />
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/watchers" className={page.secondary}>
          <ButtonIcon name="watcher" />
          Watcher Sign In
        </Link>
      </PageBar>
      <main className={form.main}>
        <h1 className={form.title}>Become a Watcher</h1>

        <div className={styles.layout}>
          <div className={styles.side}>
            <section className={styles.card} aria-labelledby="does">
              <h2 id="does">What a Watcher Does</h2>
              <ul className={styles.does}>
                <li>
                  <span className={tone.mark} data-tone="info" aria-hidden>
                    <ButtonIcon name="reports" />
                  </span>
                  <span>Reads citizen reports, and publishes the ones about public works.</span>
                </li>
                <li>
                  <span className={tone.mark} data-tone="go" aria-hidden>
                    <ButtonIcon name="shield" />
                  </span>
                  <span>Removes names, faces, and plate numbers before anything is public.</span>
                </li>
                <li>
                  <span className={tone.mark} data-tone="admin" aria-hidden>
                    <ButtonIcon name="track" />
                  </span>
                  <span>Checks what the records and the AI flag, never accusing anyone.</span>
                </li>
              </ul>
              <p className={styles.approves}>The administrator approves your application.</p>
            </section>
            <Status code={code} onCode={setCode} />
          </div>

          {justSent ? <Sent code={code} /> : <ApplicationForm onSent={sent} />}
        </div>
      </main>
    </div>
  )
}

function ApplicationForm({ onSent }: { onSent: (code: string) => void }) {
  const ids = useId()
  const [values, setValues] = useState(EMPTY)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const set = (part: keyof NewApplication) => (event: { target: { value: string } }) =>
    setValues((now) => ({ ...now, [part]: event.target.value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const wanting = missing(values)
    if (wanting) {
      setProblem(wanting)
      return
    }
    setProblem(null)
    setSending(true)
    try {
      onSent(await sendApplication(values))
    } catch (error) {
      setProblem(error instanceof ApplicationError ? error.message : 'Something went wrong.')
      setSending(false)
    }
  }

  const reason = values.reason.trim().length
  return (
    <form className={styles.card} onSubmit={submit} aria-labelledby="apply" noValidate>
      <h2 id="apply">Your Application</h2>
      <label className={form.label} htmlFor={`${ids}-name`}>
        Name
      </label>
      <input
        id={`${ids}-name`}
        className={form.input}
        autoComplete="name"
        maxLength={100}
        value={values.name}
        onChange={set('name')}
      />
      <label className={form.label} htmlFor={`${ids}-email`}>
        Email
      </label>
      <input
        id={`${ids}-email`}
        className={form.input}
        type="email"
        autoComplete="email"
        maxLength={200}
        value={values.email}
        onChange={set('email')}
      />
      <label className={form.label} htmlFor={`${ids}-place`}>
        City or municipality
      </label>
      <input
        id={`${ids}-place`}
        className={form.input}
        autoComplete="address-level2"
        placeholder="Malolos City, Bulacan"
        maxLength={120}
        value={values.place}
        onChange={set('place')}
      />
      <label className={form.label} htmlFor={`${ids}-reason`}>
        Why do you want to help?
      </label>
      <textarea
        id={`${ids}-reason`}
        className={form.textarea}
        rows={5}
        maxLength={MAX_REASON}
        value={values.reason}
        onChange={set('reason')}
      />
      <p className={form.count} aria-live="polite">
        {reason < MIN_REASON
          ? `At least ${MIN_REASON - reason} more characters`
          : `${reason.toLocaleString('en-PH')} of ${MAX_REASON.toLocaleString('en-PH')}`}
      </p>
      <p className={form.hint}>
        Only GhostWatch administrators see this, and use it to decide on your application.
      </p>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary} disabled={sending}>
        {sending ? (
          <Busy>Sending…</Busy>
        ) : (
          <>
            <ButtonIcon name="send" />
            Send Application
          </>
        )}
      </button>
    </form>
  )
}

/** The application went through: its code, shown to save. */
function Sent({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className={styles.card} aria-labelledby="sent">
      <h2 id="sent">Your Application Was Sent</h2>
      <p className={form.fieldLabel}>Your code</p>
      <p className={form.code} data-testid="application-code">
        {code}
      </p>
      <p className={form.hint}>
        Save it: it’s how you see the answer, from any device. This browser keeps it too. If you’re
        approved, we’ll also email you a link to set your password.
      </p>
      <button
        type="button"
        className={page.secondary}
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => setCopied(true))
        }}
      >
        Copy the Code
      </button>
      <Notice message={copied ? 'Code copied.' : null} onDone={() => setCopied(false)} />
    </section>
  )
}

const WORDS = {
  received: {
    label: 'Waiting',
    tone: 'wait',
    detail: 'An administrator hasn’t decided yet.',
  },
  approved: {
    label: 'Approved',
    tone: 'go',
    detail: 'Check your email for the link to set your password, then sign in.',
  },
  declined: { label: 'Not Approved', tone: 'stop', detail: null },
} as const

/** The status of an application, by its code: the saved one at once, or one typed in. */
function Status({ code, onCode }: { code: string; onCode: (code: string) => void }) {
  const ids = useId()
  const [typed, setTyped] = useState('')
  // The answer for the code it was asked about, so an older one is never shown for a newer code.
  const [answer, setAnswer] = useState<{
    code: string
    found?: TrackedApplication
    problem?: string
  } | null>(null)
  const [asked, setAsked] = useState(0)

  useEffect(() => {
    if (!code) return
    let live = true
    checkApplication(code)
      .then((found) => live && setAnswer({ code, found }))
      .catch((error: unknown) => {
        const problem = error instanceof ApplicationError ? error.message : 'Couldn’t check.'
        if (live) setAnswer({ code, problem })
      })
    return () => {
      live = false
    }
  }, [code, asked])

  const shown = answer?.code === code ? answer : null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const wanted = typed.trim().toUpperCase()
    if (!wanted) return
    onCode(wanted)
    setAsked((n) => n + 1)
  }

  return (
    <section className={styles.card} aria-labelledby="check">
      <h2 id="check">Already Applied?</h2>
      {shown?.found && (
        <div className={styles.status} data-tone={WORDS[shown.found.status].tone} role="status">
          <strong>{WORDS[shown.found.status].label}</strong>
          <span>{WORDS[shown.found.status].detail ?? shown.found.reason}</span>
          <small>
            {code} · sent {shortDate(shown.found.sent_at.slice(0, 10))}
          </small>
        </div>
      )}
      <form className={styles.lookup} onSubmit={submit}>
        <label className={form.label} htmlFor={`${ids}-code`}>
          Your application code
        </label>
        <div>
          <input
            id={`${ids}-code`}
            className={form.input}
            placeholder="GW-XXXXX-XXXXX"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <button
            type="submit"
            className={`${tone.button} ${tone.big}`}
            data-tone="admin"
            disabled={!typed.trim()}
          >
            <ButtonIcon name="track" />
            Check
          </button>
        </div>
      </form>
      {shown?.problem && (
        <p className={form.problem} role="alert">
          {shown.problem}
        </p>
      )}
    </section>
  )
}
