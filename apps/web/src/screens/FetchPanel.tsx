import { useEffect, useState } from 'react'
import type { FetchState, StaffApi } from '../api/staff'
import page from '../components/Page.module.css'
import { shortDate } from '../format/timeline'
import {
  pauseFetch,
  startFetch,
  stopFetch,
  useFetchProgress,
  type Activity,
  type Outcome,
} from '../state/dpwhFetch'
import styles from './FetchPanel.module.css'

const number = new Intl.NumberFormat('en-PH')

/** DPWH allows about 300 requests in 10 minutes: 30 a minute. */
const DPWH_LIMIT_PER_MINUTE = 30
const PAGE_SIZE = 500
const PACE_SECONDS = 2

/** The time now, ticking every `every` ms while `active` (so "3 s ago" keeps moving). */
function useNow(active: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(timer)
  }, [active, every])
  return now
}

/** "How long ago" for a moment: seconds while recent, then minutes and hours. */
function since(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 2) return 'now'
  if (seconds < 60) return `${seconds} s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  return `${Math.round(seconds / 3600)} h`
}

/** "How long ago" for the saved fetch's last news (an ISO time). */
function ago(at: string | null): string {
  if (!at) return 'not yet'
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000))
  if (seconds < 60) return `${seconds} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  return shortDate(at.slice(0, 10))
}

/** How long the rest of the list would take at one request every 2 seconds, in plain words. */
function timeLeft(requestsLeft: number): string {
  const minutes = (requestsLeft * PACE_SECONDS) / 60
  if (minutes < 1) return 'under a minute'
  if (minutes < 90) return `about ${Math.round(minutes)} min`
  const hours = minutes / 60
  if (hours < 36) return `about ${Math.round(hours)} h`
  return `about ${Math.round(hours / 24)} days`
}

const OUTCOME_WORDS: Record<Outcome, string> = {
  asking: 'Asking',
  read: 'List read',
  unchanged: 'Matches the map',
  new: 'New',
  changed: 'Changed',
  error: 'Stopped',
}

function Mark({ outcome }: { outcome: Outcome }) {
  return (
    <span className={styles.mark} data-outcome={outcome} aria-hidden="true">
      {outcome === 'asking' ? '' : outcome === 'error' ? '!' : outcome === 'read' ? '≡' : ''}
    </span>
  )
}

function Line({ line, now }: { line: Activity; now: number }) {
  return (
    <li className={styles.line} data-outcome={line.outcome}>
      <Mark outcome={line.outcome} />
      <div className={styles.lineText}>
        <p>
          <strong>{line.label}</strong>
          <span className={styles.word}>{OUTCOME_WORDS[line.outcome]}</span>
        </p>
        <p className={styles.lineDetail}>{line.detail}</p>
      </div>
      <time className={styles.lineTime}>{since(line.at, now)}</time>
    </li>
  )
}

/**
 * Fetching from DPWH, one button (ADR 0054), with everything it does in view: the request being
 * asked and the wait before the next one (a bar that fills across each 2 seconds), a live feed of
 * every project checked and what came of it, the counts, the rate against DPWH's limit, and an
 * estimate of what is left. The numbers are the running fetch's own, or the latest one's (read
 * every 5 seconds) after a reload.
 */
export function FetchPanel({ api }: { api: StaffApi }) {
  const mine = useFetchProgress()
  const [saved, setSaved] = useState<FetchState | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      api
        .latestFetch()
        .then((s) => live && setSaved(s))
        .catch(() => {})
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [api])

  const started = mine.running || mine.stopped !== null || mine.finished
  const now = useNow(mine.running)
  const at = started ? mine.page : (saved?.last_page ?? 0)
  const pages = started ? mine.pages : (saved?.total_pages ?? 0)
  const read = started ? mine.read : (saved?.read ?? 0)
  const checked = started ? mine.checked : (saved?.checked ?? 0)
  const fresh = started ? mine.fresh : (saved?.new ?? 0)
  const changed = started ? mine.changed : (saved?.changed ?? 0)
  const share = pages ? Math.min(1, at / pages) : 0
  const has = started || saved !== null
  // After a stop (or a reload mid-way) a new fetch carries on; after a finished one it starts again.
  const carryOn = mine.finished
    ? false
    : mine.stopped !== null || (saved !== null && !(saved.stopped ?? '').startsWith('Done'))

  const live = mine.running ? (mine.paused ? 'paused' : 'live') : mine.finished ? 'done' : 'idle'
  const liveWords = { live: 'Live', paused: 'Paused', done: 'Done', idle: 'Idle' }[live]

  const news =
    mine.running || mine.finished
      ? mine.doing
      : mine.stopped
        ? `Stopped: ${mine.stopped}`
        : saved?.stopped
          ? `Stopped: ${saved.stopped}`
          : saved?.last_at
            ? `Last news ${ago(saved.last_at)}.`
            : ''
  const stopped = !mine.running && !mine.finished && Boolean(mine.stopped ?? saved?.stopped)

  const minutes = mine.startedAt ? (now - mine.startedAt) / 60_000 : 0
  const rate = minutes > 0.15 ? mine.requests / minutes : 0
  const requestsLeft = Math.max(0, pages - at) * (1 + PAGE_SIZE) + mine.waiting

  const stats: [string, string][] = [
    ['Page', pages ? `${number.format(at)} of ${number.format(pages)}` : number.format(at)],
    ['Read', number.format(read)],
    ['Checked', number.format(checked)],
    ['New', number.format(fresh)],
    ['Changed', number.format(changed)],
  ]

  return (
    <section className={styles.panel} aria-label="Fetch from DPWH">
      <header className={styles.head}>
        <h2>Fetch from DPWH</h2>
        <span className={styles.live} data-live={live}>
          <span aria-hidden="true" />
          {liveWords}
        </span>
      </header>

      <div className={styles.actions}>
        {!mine.running ? (
          <button type="button" className={page.primary} onClick={() => void startFetch(api)}>
            {carryOn ? 'Carry on' : 'Fetch from DPWH'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={page.secondary}
              onClick={() => pauseFetch(!mine.paused)}
            >
              {mine.paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className={page.secondary} onClick={stopFetch}>
              Stop
            </button>
          </>
        )}
      </div>

      {has && (
        <div className={styles.body} role="group" aria-label="The latest fetch">
          {mine.running && (
            <div className={styles.now} data-phase={mine.paused ? 'idle' : mine.phase}>
              <span className={styles.spinner} aria-hidden="true" />
              <div>
                <p className={styles.nowTitle}>{mine.doing}</p>
                <div className={styles.pace} aria-hidden="true">
                  <span
                    key={mine.cycle}
                    data-phase={mine.paused ? 'idle' : mine.phase}
                    style={{ animationDuration: `${mine.waitMs}ms` }}
                  />
                </div>
              </div>
            </div>
          )}

          <div className={styles.bar} data-live={live} aria-hidden="true">
            <span style={{ width: `${share * 100}%` }} />
          </div>

          <dl className={styles.stats}>
            {stats.map(([label, value]) => (
              <div key={label} data-wide={label === 'Page'}>
                <dt>{label}</dt>
                <dd key={value} className={styles.pop}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          {!mine.running && news && (
            <p className={styles.news} data-stopped={stopped}>
              {news}
            </p>
          )}

          {mine.running && (
            <p className={styles.meter}>
              <span>
                <strong>{number.format(mine.requests)}</strong>{' '}
                {mine.requests === 1 ? 'request' : 'requests'} sent to DPWH
              </span>
              <span>
                <strong>{rate ? rate.toFixed(0) : '–'}</strong> requests a minute (DPWH allows about{' '}
                {DPWH_LIMIT_PER_MINUTE})
              </span>
              {pages > 0 && (
                <span>
                  <strong>{timeLeft(requestsLeft)}</strong> left at this pace
                </span>
              )}
            </p>
          )}

          {mine.activity.length > 0 && (
            <>
              <h3 className={styles.feedTitle}>Live feed</h3>
              <ol className={styles.feed} aria-label="Every request, newest first">
                {mine.activity.slice(0, 14).map((line) => (
                  <Line key={line.id} line={line} now={now} />
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </section>
  )
}
