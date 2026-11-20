import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { supabase } from '../api/supabase'
import page from '../components/Page.module.css'
import { checkPassword } from '../state/password'
import form from './ReportScreen.module.css'
import styles from './WatcherAuth.module.css'
import { Busy } from '../components/Busy'

/**
 * Signing in to the watchers' area, and choosing a password (A12-B8 spec item 4, ADR 0036): a
 * centered card; a password field that can be shown and warns about Caps Lock; "Forgot your
 * password?" by email; a live checklist of the password rules when choosing one.
 */

/** The centered column the sign-in cards sit in. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return <div className={styles.layout}>{children}</div>
}

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {!open && <path d="M4 4l16 16" />}
    </svg>
  )
}

/** A password field with a show/hide button and a Caps Lock warning. */
function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  describedBy,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  placeholder: string
  describedBy?: string
}) {
  const [shown, setShown] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const watchCaps = (event: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(event.getModifierState?.('CapsLock') ?? false)
  return (
    <>
      <label className={form.label} htmlFor={id}>
        {label}
      </label>
      <div className={styles.password}>
        <input
          id={id}
          className={form.input}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          aria-describedby={
            [describedBy, capsLock ? `${id}-caps` : ''].filter(Boolean).join(' ') || undefined
          }
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={watchCaps}
          onKeyUp={watchCaps}
          onBlur={() => setCapsLock(false)}
        />
        <button
          type="button"
          className={styles.eye}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={id}
          onClick={() => setShown((s) => !s)}
        >
          <EyeIcon open={!shown} />
        </button>
      </div>
      {capsLock && (
        <p id={`${id}-caps`} className={styles.caps} role="status">
          Caps Lock is on.
        </p>
      )}
    </>
  )
}

/** Sign in, or ask for a reset link. */
/** Signed in, but the watchers' area can't open: no watcher access, or the check failed. */
export function NoAccess({
  title,
  message,
  onRetry,
  onSignOut,
}: {
  title: string
  message: string
  onRetry?: () => void
  onSignOut: () => void
}) {
  return (
    <div className={styles.card} role="alert">
      <h2>{title}</h2>
      <p className={form.hint}>{message}</p>
      {onRetry && (
        <button type="button" className={page.primary} onClick={onRetry}>
          Try again
        </button>
      )}
      <button type="button" className={onRetry ? styles.link : page.primary} onClick={onSignOut}>
        Sign out
      </button>
    </div>
  )
}

export function SignIn({ linkFailed = false }: { linkFailed?: boolean }) {
  const ids = useId()
  const [mode, setMode] = useState<'sign-in' | 'forgot' | 'sent'>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const signIn = async (event: FormEvent) => {
    event.preventDefault()
    if (!email.trim() || !password) return setProblem('Enter your email and password.')
    setBusy(true)
    const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    setProblem(error ? 'That email and password don’t match a watcher account.' : null)
  }
  const sendLink = async (event: FormEvent) => {
    event.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setProblem('Enter the email you sign in with.')
    setBusy(true)
    const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/watchers`,
    })
    setBusy(false)
    // The same answer whether or not the email has an account: nothing to learn from it.
    if (error && error.status === 429) {
      return setProblem('Too many reset emails were asked for just now. Please try again later.')
    }
    setProblem(null)
    setMode('sent')
  }

  if (mode === 'sent') {
    return (
      <div className={styles.card}>
        <h2>Check your email</h2>
        <p className={form.hint}>
          If <strong>{email.trim()}</strong> has a watcher account, a link to choose a new password
          is on its way. It works once, within an hour. Look in your spam folder if it doesn’t
          arrive in a few minutes.
        </p>
        <button type="button" className={styles.link} onClick={() => setMode('sign-in')}>
          Back to sign in
        </button>
      </div>
    )
  }

  const forgot = mode === 'forgot'
  return (
    <form className={styles.card} onSubmit={forgot ? sendLink : signIn} noValidate>
      <h2>{forgot ? 'Forgot your password?' : 'Watcher sign-in'}</h2>
      <p className={form.hint}>
        {forgot
          ? 'Enter the email you sign in with, and we’ll send you a link to choose a new password.'
          : 'For GhostWatch PH’s volunteer watchers. Accounts are made by an administrator.'}
      </p>
      {linkFailed && !forgot && (
        <div className={styles.notice} role="status">
          <strong>This email link no longer works.</strong> It may have expired, been used already,
          or been cancelled. Ask an administrator for a new invite, or use{' '}
          <em>Forgot your password?</em> below for a new reset link.
        </div>
      )}
      <label className={form.label} htmlFor={`${ids}-email`}>
        Email
      </label>
      <input
        id={`${ids}-email`}
        className={form.input}
        type="email"
        inputMode="email"
        autoComplete="username"
        placeholder="you@example.com"
        autoFocus
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      {!forgot && (
        <PasswordField
          id={`${ids}-password`}
          label="Password"
          placeholder="Your password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
      )}
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary} disabled={busy}>
        {forgot ? (
          busy ? (
            <Busy>Sending…</Busy>
          ) : (
            'Send the link'
          )
        ) : busy ? (
          <Busy>Signing in…</Busy>
        ) : (
          'Sign in'
        )}
      </button>
      <button
        type="button"
        className={styles.link}
        onClick={() => {
          setProblem(null)
          setMode(forgot ? 'sign-in' : 'forgot')
        }}
      >
        {forgot ? 'Back to sign in' : 'Forgot your password?'}
      </button>
    </form>
  )
}

/**
 * Choose a password: after an invite link ("invite"), a reset link ("recovery"), or from "Change
 * password" while signed in ("change", which asks for the current one first).
 */
export function ChoosePassword({
  mode,
  email,
  onDone,
  onCancel,
}: {
  mode: 'invite' | 'recovery' | 'change'
  email?: string
  onDone: () => void
  onCancel?: () => void
}) {
  const ids = useId()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { rules, ok } = checkPassword(password)
  const matches = again.length > 0 && again === password

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ok) return setProblem('The password doesn’t meet every rule yet.')
    if (!matches) return setProblem('The two passwords don’t match.')
    setBusy(true)
    if (mode === 'change') {
      // Prove it's you: the current password signs in again before the new one is saved.
      const { error } = await supabase().auth.signInWithPassword({
        email: email ?? '',
        password: current,
      })
      if (error) {
        setBusy(false)
        return setProblem('Your current password isn’t right.')
      }
    }
    const { error } = await supabase().auth.updateUser({ password })
    setBusy(false)
    if (error) {
      // Supabase Auth's error codes, not its wording, which can change.
      return setProblem(
        error.code === 'same_password'
          ? 'Your new password must be different from your current one.'
          : error.code === 'weak_password'
            ? 'That password is too weak. Choose one that meets every rule above.'
            : 'The password couldn’t be saved. Please try again.',
      )
    }
    onDone()
  }

  const title = {
    invite: 'Choose your password',
    recovery: 'Choose a new password',
    change: 'Change your password',
  }[mode]
  return (
    <form className={styles.card} onSubmit={submit} noValidate>
      <h2>{title}</h2>
      <p className={form.hint}>
        {mode === 'invite'
          ? 'Welcome to GhostWatch PH. You’ll use this password with your email to sign in.'
          : 'You’ll use it with your email to sign in from now on.'}
      </p>
      {mode === 'change' && (
        <PasswordField
          id={`${ids}-current`}
          label="Current password"
          placeholder="Your current password"
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
        />
      )}
      <PasswordField
        id={`${ids}-new`}
        label="New password"
        placeholder="At least 8 characters"
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
        describedBy={`${ids}-rules`}
      />
      <ul id={`${ids}-rules`} className={styles.rules} aria-label="Password rules">
        {rules.map((rule) => (
          <li key={rule.id} data-met={rule.met}>
            <span className={styles.mark} aria-hidden>
              {rule.met ? '✓' : '○'}
            </span>
            {rule.label}
            <span className={styles.hidden}>{rule.met ? ' (done)' : ' (not yet)'}</span>
          </li>
        ))}
      </ul>
      <PasswordField
        id={`${ids}-again`}
        label="Type it again"
        placeholder="The same password"
        autoComplete="new-password"
        value={again}
        onChange={setAgain}
      />
      {again.length > 0 && (
        <p className={matches ? styles.ok : form.problem}>
          {matches ? '✓ The passwords match.' : 'The passwords don’t match.'}
        </p>
      )}
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <button type="submit" className={page.primary} disabled={busy || !ok || !matches}>
        {busy ? <Busy>Saving…</Busy> : 'Save password'}
      </button>
      {onCancel && (
        <button type="button" className={styles.link} onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  )
}
