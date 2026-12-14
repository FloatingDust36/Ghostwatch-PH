import { useEffect, useState } from 'react'
import { StaffError, type ApiError, type StaffApi } from '../api/staff'
import { dayKey, timeOf } from '../state/audit'
import { Skeleton } from '../components/Skeleton'
import { Busy } from '../components/Busy'
import form from './ReportScreen.module.css'
import styles from './ErrorsTab.module.css'

/**
 * What broke in the API (ADR 0098). Kept here and sent to no one else, so this page is the only
 * place anyone sees it. A row carries nothing read from the request: no report text, no pin, no
 * sender. The newest first, a page at a time.
 */
const PAGE = 50

const messageOf = (error: unknown) =>
  error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'

export function ErrorsTab({ api }: { api: StaffApi }) {
  const [errors, setErrors] = useState<ApiError[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [open, setOpen] = useState<number | null>(null)

  // The first page. Nothing is set until the answer comes, and not at all if the tab has gone.
  useEffect(() => {
    let cancelled = false
    api
      .errors(undefined, PAGE)
      .then((page) => {
        if (cancelled) return
        setErrors(page)
        setDone(page.length < PAGE)
      })
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api])

  /** The next page, from the oldest id shown. */
  const older = async () => {
    if (!errors?.length) return
    setBusy(true)
    try {
      const page = await api.errors(errors.at(-1)?.id, PAGE)
      setProblem(null)
      setDone(page.length < PAGE)
      setErrors([...errors, ...page])
    } catch (error: unknown) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={styles.card} aria-label="Errors">
      <p className={styles.lead}>
        What broke in the API, kept here and sent nowhere else. Nothing a person typed is in these
        rows.
      </p>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      {!errors ? (
        <Skeleton label="Loading the errors" shape="table" count={6} />
      ) : errors.length === 0 ? (
        <p className={styles.note}>Nothing has broken in the last 30 days.</p>
      ) : (
        <>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">What</th>
                <th scope="col">Where</th>
              </tr>
            </thead>
            {groupByDay(errors).map((day) => (
              <tbody key={day.label}>
                <tr className={styles.day}>
                  <th colSpan={3} scope="colgroup">
                    {day.label}
                  </th>
                </tr>
                {day.errors.map((e) => (
                  <tr key={e.id}>
                    <td className={styles.time}>
                      <time dateTime={e.at}>{timeOf(e.at)}</time>
                    </td>
                    <td>
                      <span className={styles.kind}>{e.kind}</span>
                      {e.message && <span className={styles.message}>{e.message}</span>}
                    </td>
                    <td className={styles.where}>
                      <code>
                        {e.method} {e.route}
                      </code>
                      {e.trace && (
                        <button
                          type="button"
                          className={styles.trace}
                          aria-expanded={open === e.id}
                          onClick={() => setOpen(open === e.id ? null : e.id)}
                        >
                          {open === e.id ? 'Hide Trace' : 'Show Trace'}
                        </button>
                      )}
                      {open === e.id && e.trace && <pre className={styles.lines}>{e.trace}</pre>}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <div className={styles.end}>
            {done ? (
              <p className={styles.note}>That’s all that is kept.</p>
            ) : (
              <button
                type="button"
                className={styles.older}
                disabled={busy}
                onClick={() => void older()}
              >
                {busy ? <Busy>Loading…</Busy> : 'Show Older'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** The errors in days, newest first, labelled in Philippine time like the audit log. */
function groupByDay(errors: readonly ApiError[]) {
  const days: { label: string; errors: ApiError[] }[] = []
  for (const error of errors) {
    const label = dayKey(new Date(error.at))
    if (days.at(-1)?.label === label) days.at(-1)!.errors.push(error)
    else days.push({ label, errors: [error] })
  }
  return days
}
