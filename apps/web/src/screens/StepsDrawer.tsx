import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RunStep, StaffApi, WorkingProject } from '../api/staff'
import type { RunnerStatus } from '../state/runner'
import styles from './StepsDrawer.module.css'

const MARKS: Record<RunStep['status'], string> = {
  done: '✓',
  warning: '!',
  failed: '✕',
  skipped: '–',
}

/** A step's detail as readable text: the JSON the step kept, indented. */
const detailText = (detail: Record<string, unknown>) => JSON.stringify(detail, null, 2)

/**
 * The steps of processing one project, in a drawer that slides in from the right (as the changes
 * do): each step as it finishes, opening to what it found, like a tool call.
 * A ring turns while this project is being processed; if another one is, it says so and waits.
 * The steps are read every 1.5 seconds; the drawer closes with its ✕, Esc, or a click outside it,
 * and processing carries on.
 */
export function StepsDrawer({
  api,
  contractId,
  runner,
  onClose,
  onReview,
}: {
  api: StaffApi
  contractId: string
  runner: RunnerStatus
  onClose: () => void
  /** Go to the project's page to review its draft. */
  onReview: () => void
}) {
  const [project, setProject] = useState<WorkingProject | null>(null)
  const [step, setStep] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      api
        .project(contractId)
        .then((value) => live && setProject(value))
        .catch(() => {})
    void load()
    const timer = window.setInterval(() => void load(), 1500)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [api, contractId])

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  const steps = project?.run?.steps ?? []
  const mine = runner.contractId === contractId
  const state = project?.state
  const waiting = !mine && (state === 'queued' || state === 'running')
  const done = state === 'draft'
  const line = mine
    ? runner.doing
      ? `${runner.doing}…`
      : 'Starting…'
    : waiting
      ? 'Waiting its turn: another project is being processed.'
      : done
        ? 'Done: its draft is ready to review.'
        : state === 'failed'
          ? (project?.run?.error ?? 'The run failed. Retry it from the list.')
          : state === 'published'
            ? 'Published.'
            : steps.length === 0
              ? 'Press Process in the list to start.'
              : ''

  return createPortal(
    <div className={styles.layer}>
      <button
        type="button"
        className={styles.backdrop}
        aria-label="Close the steps"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside className={styles.panel} role="dialog" aria-label={`Steps of ${contractId}`}>
        <header className={styles.head}>
          <div>
            <p className={styles.kicker}>{done ? 'Processed' : 'Processing'}</p>
            <h2>{contractId}</h2>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Close the steps"
          >
            ✕
          </button>
        </header>

        <p className={styles.line} data-live={mine}>
          {mine && <span className={styles.ring} aria-hidden="true" />}
          {line}
        </p>
        {runner.problem && mine && <p className={styles.problem}>{runner.problem}</p>}
        {(mine || waiting) && (
          <div className={styles.sweep} data-waiting={waiting} aria-hidden="true" />
        )}

        <p className={styles.count}>
          {steps.length} {steps.length === 1 ? 'step' : 'steps'} done
        </p>
        <ol className={styles.steps}>
          {steps.map((s) => {
            const hasDetail = Object.keys(s.detail ?? {}).length > 0
            return (
              <li key={s.position} data-status={s.status}>
                <button
                  type="button"
                  className={styles.step}
                  aria-expanded={step === s.position}
                  disabled={!hasDetail}
                  onClick={() => setStep((old) => (old === s.position ? null : s.position))}
                >
                  <span className={styles.mark} aria-hidden="true">
                    {MARKS[s.status]}
                  </span>
                  <span className={styles.stepText}>
                    <strong>{s.name}</strong>
                    <span>{s.summary}</span>
                  </span>
                  {hasDetail && (
                    <span
                      className={styles.chevron}
                      data-open={step === s.position}
                      aria-hidden="true"
                    />
                  )}
                </button>
                {step === s.position && hasDetail && (
                  <pre className={styles.detail}>{detailText(s.detail)}</pre>
                )}
              </li>
            )
          })}
          {mine && (
            <li data-status="working" className={styles.working}>
              <span className={styles.step}>
                <span className={styles.mark} aria-hidden="true" />
                <span className={styles.stepText}>
                  <strong>Working</strong>
                  <span>{runner.doing ? `${runner.doing}…` : 'Starting…'}</span>
                </span>
              </span>
            </li>
          )}
        </ol>
        {done && (
          <button type="button" className={styles.review} onClick={onReview}>
            Review the draft
            <span aria-hidden="true">→</span>
          </button>
        )}
      </aside>
    </div>,
    document.body,
  )
}
