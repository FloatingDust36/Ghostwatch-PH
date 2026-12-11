import { useEffect, useId, useState } from 'react'
import {
  DECLINE_REASONS,
  StaffError,
  type Application,
  type DeclineReason,
  type Invited,
  type StaffApi,
} from '../api/staff'
import { Busy } from '../components/Busy'
import { ButtonIcon } from '../components/ButtonIcon'
import { Notice } from '../components/Notice'
import { Skeleton } from '../components/Skeleton'
import tone from '../styles/tone.module.css'
import form from './ReportScreen.module.css'
import styles from './TeamTab.module.css'

/**
 * Applications to be a watcher (A23), at the top of the Team tab: the waiting ones, each approved
 * (they are emailed a link to set their password) or declined with a reason (shown to them by
 * their code), and the decided
 * ones on request.
 */

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' })

const messageOf = (error: unknown) =>
  error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'

/** The link to set a password, to pass on by hand when the email couldn't go. */
type ByHand = { email: string; link: string }

function Waiting({
  application,
  api,
  onDecided,
}: {
  application: Application
  api: StaffApi
  onDecided: (message: string, byHand: ByHand | null) => void
}) {
  const ids = useId()
  const [asking, setAsking] = useState<'approve' | 'decline' | null>(null)
  const [reason, setReason] = useState<DeclineReason>('not_enough_detail')
  const [own, setOwn] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { id, name, email } = application

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }

  const approve = () =>
    run(async () => {
      const sent: Invited = await api.approveApplication(id)
      if (sent.emailed)
        onDecided(`${name} was approved. We emailed ${email} a link to set a password.`, null)
      else onDecided(`${name} was approved.`, { email, link: sent.invite_link })
    })

  const decline = () => {
    if (reason === 'own' && own.trim().length < 10) {
      return setProblem('Write the reason in at least 10 characters.')
    }
    return run(async () => {
      await api.declineApplication(id, reason, own.trim() || undefined)
      onDecided(`${name} was declined, and will see why when they check their code.`, null)
    })
  }

  return (
    <li className={styles.member}>
      <div className={styles.row}>
        <span className={`${tone.mark} ${styles.initial}`} data-tone="wait" aria-hidden>
          {name.charAt(0).toUpperCase()}
        </span>
        <div className={styles.info}>
          <div className={styles.who}>
            <strong>{name}</strong>
            <span className={styles.when}>{application.place}</span>
          </div>
          <div className={styles.meta}>
            <span>{email}</span>
            <span className={styles.when}>Applied {day(application.created_at)}</span>
          </div>
          <p className={styles.reason}>{application.reason}</p>
        </div>
        {asking === null && (
          <div className={styles.actions}>
            <button
              type="button"
              className={tone.solid}
              data-tone="go"
              onClick={() => setAsking('approve')}
            >
              <ButtonIcon name="yes" />
              Approve
            </button>
            <button
              type="button"
              className={tone.button}
              data-tone="stop"
              onClick={() => setAsking('decline')}
            >
              <ButtonIcon name="no" />
              Decline
            </button>
          </div>
        )}
        {asking === 'approve' && (
          <div className={styles.actions}>
            <span className={styles.ask}>
              Let {name} read citizen reports before they’re public?
            </span>
            <button
              type="button"
              className={tone.solid}
              data-tone="go"
              disabled={busy}
              onClick={() => void approve()}
            >
              {busy ? <Busy>Approving…</Busy> : 'Yes, Approve'}
            </button>
            <button type="button" className={styles.action} onClick={() => setAsking(null)}>
              Back
            </button>
          </div>
        )}
      </div>

      {asking === 'decline' && (
        <div className={styles.decline}>
          <label className={form.label} htmlFor={`${ids}-reason`}>
            Why? They will read this.
          </label>
          <select
            id={`${ids}-reason`}
            className={form.input}
            value={reason}
            onChange={(event) => setReason(event.target.value as DeclineReason)}
          >
            {Object.entries(DECLINE_REASONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value="own">In your own words…</option>
          </select>
          {/* The list cuts a long reason off; this is the whole of what they will read. */}
          {reason !== 'own' && <p className={form.hint}>{DECLINE_REASONS[reason]}</p>}
          {reason === 'own' && (
            <textarea
              className={form.textarea}
              aria-label="Your reason"
              maxLength={300}
              rows={3}
              value={own}
              onChange={(event) => setOwn(event.target.value)}
            />
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className={tone.solid}
              data-tone="stop"
              disabled={busy}
              onClick={() => void decline()}
            >
              {busy ? <Busy>Declining…</Busy> : 'Decline Application'}
            </button>
            <button type="button" className={styles.action} onClick={() => setAsking(null)}>
              Back
            </button>
          </div>
        </div>
      )}
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
    </li>
  )
}

export function Applications({ api, onApproved }: { api: StaffApi; onApproved: () => void }) {
  const ids = useId()
  const [all, setAll] = useState<Application[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [byHand, setByHand] = useState<ByHand | null>(null)
  const [showDecided, setShowDecided] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    api
      .applications()
      .then((list) => !cancelled && setAll(list))
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, version])

  const decided = (message: string, left: ByHand | null) => {
    setNotice(message)
    setByHand(left)
    setVersion((v) => v + 1)
    onApproved()
  }

  const waiting = all?.filter((a) => a.status === 'received') ?? []
  const done = all?.filter((a) => a.status !== 'received') ?? []

  return (
    <section className={styles.card} data-tone="wait" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`}>
        <span className={tone.mark} aria-hidden>
          <ButtonIcon name="inbox" />
        </span>
        Applications{waiting.length > 0 && <span className={styles.total}>{waiting.length}</span>}
      </h2>
      <Notice message={notice} onDone={() => setNotice(null)} />
      {byHand && (
        <div className={styles.fallback} role="status">
          <p>
            <strong>The email couldn’t be sent.</strong> Send this one-time link to{' '}
            <strong>{byHand.email}</strong> another way (it works once, for 24 hours):
          </p>
          <input
            className={form.input}
            readOnly
            value={byHand.link}
            aria-label="Link to set a password"
          />
        </div>
      )}
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      {!all ? (
        !problem && <Skeleton label="Loading the applications" shape="table" count={2} />
      ) : waiting.length === 0 ? (
        <p className={form.hint}>No applications are waiting.</p>
      ) : (
        <ul className={styles.list} aria-label="Waiting applications">
          {waiting.map((a) => (
            <Waiting key={a.id} application={a} api={api} onDecided={decided} />
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <>
          <button
            type="button"
            className={`${styles.action} ${styles.more}`}
            aria-expanded={showDecided}
            onClick={() => setShowDecided((s) => !s)}
          >
            {showDecided ? 'Hide Decided' : `Show Decided (${done.length})`}
          </button>
          {showDecided && (
            <ul className={styles.list} aria-label="Decided applications">
              {done.map((a) => (
                <li key={a.id} className={styles.member}>
                  <div className={styles.who}>
                    <strong>{a.name}</strong>
                    <span className={styles.when}>{a.place}</span>
                  </div>
                  <div className={styles.meta}>
                    <span>{a.email}</span>
                    <span
                      className={tone.badge}
                      data-tone={a.status === 'approved' ? 'go' : 'stop'}
                    >
                      {a.status === 'approved' ? 'Approved' : 'Declined'}
                    </span>
                    {a.decided_at && <span className={styles.when}>{day(a.decided_at)}</span>}
                  </div>
                  {a.decline_reason && <p className={styles.reason}>{a.decline_reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
