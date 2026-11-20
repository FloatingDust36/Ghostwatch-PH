import { useEffect, useState } from 'react'
import { Skeleton } from '../components/Skeleton'
import { StaffError, type StaffApi } from '../api/staff'
import type { RedFlagCode } from '../data'
import { DOCUMENT_FLAG_LABELS } from '../format/documentFlags'
import { RED_FLAG_LABELS } from '../format/redFlags'
import { evaluate, shareText, SOURCE_LABELS, TOO_FEW, type Evaluation } from '../state/evaluation'
import form from './ReportScreen.module.css'
import styles from './StaffScreen.module.css'

/**
 * How well the document reading and the red flags hold up, from watchers' decisions (A11 part,
 * docs/specs/A11-evaluation-from-reviews.md): facts marked right or wrong on draft cards, and
 * red flags reviewed. Watchers only.
 */
export function EvaluationTab({ api }: { api: StaffApi }) {
  const [result, setResult] = useState<Evaluation | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api
      .evaluation()
      .then((counts) => live && setResult(evaluate(counts)))
      .catch(
        (error: unknown) =>
          live &&
          setProblem(
            error instanceof StaffError ? error.message : 'Something went wrong. Please try again.',
          ),
      )
    return () => {
      live = false
    }
  }, [api])

  if (problem) return <p className={form.problem}>{problem}</p>
  if (!result) return <Skeleton label="Counting" shape="columns" />
  const flagName = (code: string) =>
    RED_FLAG_LABELS[code as RedFlagCode] ??
    DOCUMENT_FLAG_LABELS[code as keyof typeof DOCUMENT_FLAG_LABELS] ??
    code

  return (
    <div className={styles.columns}>
      <section className={styles.card} aria-label="Facts read from documents">
        <h2>Facts read from documents</h2>
        <p className={form.hint}>
          Marked right or wrong by watchers on draft cards. Every fact is kept only with a passage
          found in the document, so each can be checked against its source.
        </p>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Fact</th>
                <th>Read</th>
                <th>Checked</th>
                <th>Right</th>
              </tr>
            </thead>
            <tbody>
              {result.facts.map((f) => (
                <tr key={f.fact}>
                  <td>{f.label}</td>
                  <td>{f.read}</td>
                  <td>{f.checked}</td>
                  <td>{shareText(f.accuracy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card} aria-label="Red flags">
        <h2>Red flags</h2>
        <p className={form.hint}>
          Held up: reviewed or escalated. Didn’t: dismissed. Across all reviewed red flags,{' '}
          <strong>{shareText(result.baseline)}</strong> held up: the line each kind reads against.
        </p>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Red flag</th>
                <th>Raised by</th>
                <th>Raised</th>
                <th>Not reviewed</th>
                <th>Held up</th>
              </tr>
            </thead>
            <tbody>
              {result.flags.map((f) => (
                <tr key={`${f.source}-${f.code}`}>
                  <td>{flagName(f.code)}</td>
                  <td>{SOURCE_LABELS[f.source]}</td>
                  <td>{f.raised}</td>
                  <td>{f.unreviewed}</td>
                  <td>{shareText(f.precision)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card} aria-label="Documents">
        <h2>Documents</h2>
        <p className={form.hint}>Of the {result.documents.linked} documents linked in runs:</p>
        <dl className={styles.figures}>
          <div>
            <dt>Read</dt>
            <dd>{shareText(result.documents.read)}</dd>
          </div>
          <div>
            <dt>Couldn’t be read</dt>
            <dd>{shareText(result.documents.unreadable)}</dd>
          </div>
          <div>
            <dt>No free AI model at the time</dt>
            <dd>{shareText(result.documents.abstained)}</dd>
          </div>
          <div>
            <dt>Not fetched (bot-protected link)</dt>
            <dd>{shareText(result.documents.notFetched)}</dd>
          </div>
        </dl>
        <p className={form.hint}>
          A share over fewer than {TOO_FEW} checks says “too few”: not enough to tell.
        </p>
      </section>
    </div>
  )
}
