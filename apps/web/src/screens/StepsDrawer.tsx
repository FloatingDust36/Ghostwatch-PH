import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RunStep, StaffApi, WorkingProject } from '../api/staff'
import {
  canRetry,
  changesOf,
  itemsOf,
  plainName,
  plainSummary,
  stageFromDoing,
  stageOf,
  STAGE_PLAN,
  took,
  type StageKey,
} from '../format/stepWords'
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
 * do), grouped into five stages (Record, AI review, Satellite, Documents, Draft): each stage with
 * its steps as they finish, opening to what they found, like a tool call, and how long each took.
 * One bar shows how far along the run is, and says how many of the five stages are done (each
 * stage has one to four steps, shown under it). A ring turns while this project is being
 * processed; if another one is, it says so and waits. The steps are read every 1.5 seconds; the
 * drawer closes with its ✕, Esc, or a click outside it (processing carries on), and by itself
 * when the draft it watched being made is ready. If the AI or the pictures were busy, it offers
 * to run the project again.
 */
export function StepsDrawer({
  api,
  contractId,
  runner,
  onClose,
  onRunAgain,
}: {
  api: StaffApi
  contractId: string
  runner: RunnerStatus
  onClose: () => void
  /** Queue the project again (every step runs again). */
  onRunAgain: () => void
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

  const steps = useMemo(() => project?.run?.steps ?? [], [project])
  const mine = runner.contractId === contractId
  const state = project?.state
  const waiting = !mine && (state === 'queued' || state === 'running')
  const done = state === 'draft'

  // Once the work this drawer watched is finished and the draft is ready, it closes by itself:
  // the project's Review button is then the way in. Opened on a draft already made, it stays.
  const watched = useRef(false)
  useEffect(() => {
    if (state === 'queued' || state === 'running') watched.current = true
    else if (state === 'draft' && watched.current) onClose()
  }, [state, onClose])

  // The steps in each stage, and the stage being worked on (the first not yet complete).
  const grouped = useMemo(() => {
    const by: Record<StageKey, RunStep[]> = {
      record: [],
      ai: [],
      satellite: [],
      documents: [],
      draft: [],
    }
    for (const s of steps) by[stageOf(s.name)].push(s)
    return by
  }, [steps])
  // The stage being worked on: what the page says it is doing (else the last stage with a step).
  const finished = !mine && !waiting
  const lastStage = steps.length ? stageOf(steps[steps.length - 1].name) : 'record'
  const activeStage = mine ? (stageFromDoing(runner.doing) ?? lastStage) : undefined

  // How long each step took: from the one before it finishing (the first, from the run's start).
  const duration = (s: RunStep): string => {
    const at = steps.indexOf(s)
    return took(
      at > 0 ? steps[at - 1].finished_at : (project?.run?.started_at ?? null),
      s.finished_at,
    )
  }

  // A stage is done when it has steps and is not the one being worked on (a project already on
  // the map has fewer record steps, so counting a stage's steps would never finish it).
  const stagesDone = STAGE_PLAN.filter(
    (s) => grouped[s.key].length > 0 && s.key !== activeStage,
  ).length

  const retry =
    !mine &&
    !waiting &&
    (done || state === 'failed') &&
    steps.some((s) => canRetry(s.status, s.summary))
  const line = mine
    ? runner.doing
      ? `${runner.doing}…`
      : 'Starting…'
    : waiting
      ? 'Waiting its turn: another project is being processed.'
      : done
        ? 'Done: its draft is ready to review.'
        : state === 'failed'
          ? (project?.run?.error ?? 'The run failed. Run it again from the list.')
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

        <div className={styles.progress}>
          <div className={styles.bar} data-live={mine} aria-hidden="true">
            <span
              style={{
                width: `${(finished ? (steps.length ? 1 : 0) : Math.min(1, (stagesDone + (activeStage ? 0.5 : 0)) / STAGE_PLAN.length)) * 100}%`,
              }}
            />
          </div>
          <p className={styles.count}>
            {stagesDone} of {STAGE_PLAN.length} stages
          </p>
        </div>

        <div className={styles.stages}>
          {STAGE_PLAN.map((stage) => {
            const inStage = grouped[stage.key]
            const bad = inStage.some((s) => s.status === 'failed')
            const odd = inStage.some((s) => s.status === 'warning' || s.status === 'skipped')
            const mark =
              stage.key === activeStage
                ? 'active'
                : inStage.length > 0
                  ? bad
                    ? 'failed'
                    : odd
                      ? 'odd'
                      : 'done'
                  : 'todo'
            return (
              <section key={stage.key} className={styles.stage} data-mark={mark}>
                <h3>
                  <span className={styles.stageMark} aria-hidden="true">
                    {mark === 'done' ? '✓' : mark === 'odd' ? '!' : mark === 'failed' ? '✕' : ''}
                  </span>
                  {stage.name}
                  {inStage.length > 0 && (
                    <span className={styles.stageCount}>
                      {inStage.length} {inStage.length === 1 ? 'step' : 'steps'}
                    </span>
                  )}
                </h3>
                {inStage.length > 0 && (
                  <ol className={styles.steps}>
                    {inStage.map((s) => {
                      const hasDetail = Object.keys(s.detail ?? {}).length > 0
                      const summary = plainSummary(s.summary)
                      const listed =
                        s.name === 'AI review of the record'
                          ? itemsOf(summary)
                          : changesOf(s.detail)
                      const time = duration(s)
                      return (
                        <li key={s.position} data-status={s.status}>
                          <button
                            type="button"
                            className={styles.step}
                            aria-expanded={step === s.position}
                            disabled={!hasDetail}
                            onClick={() =>
                              setStep((old) => (old === s.position ? null : s.position))
                            }
                          >
                            <span className={styles.mark} aria-hidden="true">
                              {MARKS[s.status]}
                            </span>
                            <span className={styles.stepText}>
                              <strong>{plainName(s.name)}</strong>
                              {listed ? (
                                <>
                                  <span>{listed.headline}</span>
                                  <ul className={styles.items}>
                                    {listed.items.map((item) => (
                                      <li key={item}>{item}</li>
                                    ))}
                                  </ul>
                                </>
                              ) : (
                                <span>{summary}</span>
                              )}
                            </span>
                            <span className={styles.aside}>
                              {time && <span className={styles.time}>{time}</span>}
                              {hasDetail && (
                                <span
                                  className={styles.chevron}
                                  data-open={step === s.position}
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                          </button>
                          {step === s.position && hasDetail && (
                            <pre className={styles.detail}>{detailText(s.detail)}</pre>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                )}
              </section>
            )
          })}
        </div>

        {retry && (
          <div className={styles.retry}>
            <p>
              Some steps were skipped because no free model gave an answer (open a step to see why
              each one didn’t). Running the project again tries them again; it runs every step
              again.
            </p>
            <button type="button" className={styles.again} onClick={onRunAgain}>
              Run again
            </button>
          </div>
        )}
      </aside>
    </div>,
    document.body,
  )
}
