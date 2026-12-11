import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Skeleton } from '../components/Skeleton'
import { StaffError, type AuditEntry, type Member, type StaffApi } from '../api/staff'
import {
  AUDIT_KINDS,
  byDay,
  describe,
  timeOf,
  toneOf,
  WHOLE_LOG,
  type AuditFilter,
  type AuditKind,
} from '../state/audit'
import form from './ReportScreen.module.css'
import styles from './AuditTab.module.css'
import { Busy } from '../components/Busy'

/**
 * The audit log tab (administrators; A12-B8 spec item 7): every action as a sentence, grouped by
 * day, in a table that fills the window and scrolls on its own. Filtered by kind (sign-ins only
 * under their own), by who, and by dates; the first page is as many entries as fit, and "Show
 * older" adds as many again.
 */

const ROW = 44 // about one entry's height, to fit the first page to the window
const pageSizeFor = (height: number) => Math.min(200, Math.max(10, Math.ceil(height / ROW) + 3))

const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const messageOf = (error: unknown) =>
  error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'

export function AuditTab({ api, meEmail }: { api: StaffApi; meEmail: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)
  const [size, setSize] = useState<number | null>(null)
  const [filter, setFilter] = useState<AuditFilter>(WHOLE_LOG)
  const [people, setPeople] = useState<Member[]>([])
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  // The table fills the window below the filters; the first page is as many entries as fit.
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current
      if (!el) return
      const top = el.getBoundingClientRect().top + window.scrollY
      const h = Math.max(320, window.innerHeight - top - 24)
      setHeight(h)
      setSize((s) => s ?? pageSizeFor(h))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [filter])

  useEffect(() => {
    let cancelled = false
    api
      .members()
      .then(
        (list) => !cancelled && setPeople([...list].sort((a, b) => a.email.localeCompare(b.email))),
      )
      .catch(() => {}) // the log still works without the list of names
    return () => {
      cancelled = true
    }
  }, [api])

  useEffect(() => {
    if (!size) return
    let cancelled = false
    box.current?.scrollTo?.({ top: 0 })
    api
      .audit({ ...filter, limit: size })
      .then((page) => {
        if (cancelled) return
        setEntries(page)
        setDone(page.length < size)
      })
      .catch((error: unknown) => !cancelled && setProblem(messageOf(error)))
    return () => {
      cancelled = true
    }
  }, [api, filter, size])

  const older = async () => {
    if (!entries?.length || !size) return
    setBusy(true)
    try {
      const page = await api.audit({ ...filter, limit: size, before: entries.at(-1)!.id })
      setEntries([...entries, ...page])
      setDone(page.length < size)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  // A new filter starts the log again from the newest entry.
  const choose = (next: AuditFilter) => {
    setEntries(null)
    setProblem(null)
    setFilter(next)
  }
  const set = (change: Partial<AuditFilter>) => choose({ ...filter, ...change })
  const filtered = JSON.stringify(filter) !== JSON.stringify(WHOLE_LOG)
  const max = today()

  return (
    <section className={styles.card} aria-label="Audit log">
      <div className={styles.filters}>
        <div className={styles.kinds} role="group" aria-label="Kind">
          {(Object.keys(AUDIT_KINDS) as AuditKind[]).map((kind) => (
            <button
              key={kind}
              type="button"
              className={styles.kind}
              aria-pressed={filter.kind === kind}
              onClick={() => set({ kind })}
            >
              {AUDIT_KINDS[kind]}
            </button>
          ))}
        </div>
        <div className={styles.fields}>
          <label className={styles.field}>
            <span>Who</span>
            <select
              className={form.input}
              value={filter.who ?? ''}
              onChange={(event) => set({ who: event.target.value || null })}
            >
              <option value="">Anyone</option>
              {people.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.email === meEmail ? `${m.email} (you)` : m.email}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>From</span>
            <input
              className={form.input}
              type="date"
              value={filter.from}
              max={filter.to || max}
              onChange={(event) => set({ from: event.target.value })}
            />
          </label>
          <label className={styles.field}>
            <span>To</span>
            <input
              className={form.input}
              type="date"
              value={filter.to}
              min={filter.from || undefined}
              max={max}
              onChange={(event) => set({ to: event.target.value })}
            />
          </label>
          {filtered && (
            <button type="button" className={styles.clear} onClick={() => choose(WHOLE_LOG)}>
              Clear Filters
            </button>
          )}
        </div>
      </div>
      {problem && (
        <p className={form.problem} role="alert">
          {problem}
        </p>
      )}
      <div
        ref={box}
        className={styles.box}
        style={height ? { height } : undefined}
        role="region"
        aria-label="Audit log entries"
        tabIndex={0}
      >
        {!entries ? (
          <Skeleton label="Loading the log" shape="table" count={8} />
        ) : entries.length === 0 ? (
          <p className={styles.note}>
            {filtered ? 'Nothing in the log matches these filters.' : 'Nothing has happened yet.'}
          </p>
        ) : (
          <>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Who</th>
                  <th scope="col">What Happened</th>
                </tr>
              </thead>
              {byDay(entries).map((day) => (
                <tbody key={day.label}>
                  <tr className={styles.day}>
                    <th colSpan={3} scope="colgroup">
                      {day.label}
                    </th>
                  </tr>
                  {day.entries.map((e) => (
                    <tr key={e.id}>
                      <td className={styles.time}>
                        <time dateTime={e.at}>{timeOf(e.at)}</time>
                      </td>
                      <td className={styles.who}>{e.actor_email ?? 'Former watcher'}</td>
                      <td>
                        <span className={styles.dot} data-tone={toneOf(e)} aria-hidden />
                        {describe(e)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
            <div className={styles.end}>
              {done ? (
                <p className={styles.note}>
                  {filtered ? 'No older entries match.' : 'That’s the start of the log.'}
                </p>
              ) : (
                <button type="button" className={styles.older} disabled={busy} onClick={older}>
                  {busy ? <Busy>Loading…</Busy> : 'Show Older'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
