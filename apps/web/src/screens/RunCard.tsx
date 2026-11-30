import { useEffect, useState } from 'react'
import type { RunStep, StaffApi, WorkingProject } from '../api/staff'
import type { RunnerStatus } from '../state/runner'
import styles from './RunCard.module.css'

const MARKS: Record<RunStep['status'], string> = {
  done: '✓',
  warning: '!',
  failed: '✕',
  skipped: '–',
}

/** A step's detail as readable text: the JSON the step kept, indented. */
const detailText = (detail: Record<string, unknown>) => JSON.stringify(detail, null, 2)

/**
 * The project being run, like a tool call: one line that says what is happening (a ring turns, a
 * band sweeps), which opens to the steps so far, each opening to what it found. The steps are
 * read every 1.5 seconds while the run goes on.
 */
export function RunCard({ api, runner }: { api: StaffApi; runner: RunnerStatus }) {
  const id = runner.contractId
  const [project, setProject] = useState<{ id: string; value: WorkingProject } | null>(null)
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<number | null>(null)

  useEffect(() => {
    if (!id) return
    let live = true
    const load = () =>
      api
        .project(id)
        .then((value) => live && setProject({ id, value }))
        .catch(() => {})
    void load()
    const timer = window.setInterval(() => void load(), 1500)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [api, id])

  if (!id && !runner.problem) return null
  const steps = project && project.id === id ? (project.value.run?.steps ?? []) : []
  const latest = steps[steps.length - 1]

  return (
    <section className={styles.card} aria-label="The project being run" data-open={open}>
      <button
        type="button"
        className={styles.head}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={styles.ring} aria-hidden="true" />
        <span className={styles.title}>
          <strong>Running {id}</strong>
          <span className={styles.live}>
            {runner.doing ? `${runner.doing}…` : (latest?.summary ?? 'Starting…')}
          </span>
          <span className={styles.count}>
            {steps.length} {steps.length === 1 ? 'step' : 'steps'} done
          </span>
        </span>
        <span className={styles.chevron} data-open={open} aria-hidden="true" />
      </button>
      <div className={styles.sweep} aria-hidden="true" />
      {runner.problem && <p className={styles.problem}>{runner.problem}</p>}

      {open && (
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
          {id && (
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
      )}
    </section>
  )
}
