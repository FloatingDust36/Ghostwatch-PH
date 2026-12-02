import { useEffect, useState } from 'react'
import type { FetchState, StaffApi } from '../api/staff'
import { shortDate } from '../format/timeline'
import {
  pauseFetch,
  PAGE_SIZE,
  startFetch,
  stopFetch,
  useFetchProgress,
  type Activity,
  type Outcome,
} from '../state/dpwhFetch'
import styles from './FetchPanel.module.css'

const number = new Intl.NumberFormat('en-PH')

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

const OUTCOME_WORDS: Record<Outcome, string> = {
  asking: 'Asking',
  read: 'List read',
  unchanged: 'Matches the map',
  new: 'New',
  changed: 'Changed',
  error: 'Stopped',
  paused: '',
  resumed: '',
}

function Mark({ outcome }: { outcome: Outcome }) {
  return (
    <span className={styles.mark} data-outcome={outcome} aria-hidden="true">
      {outcome === 'error'
        ? '!'
        : outcome === 'read'
          ? '≡'
          : outcome === 'paused'
            ? 'II'
            : outcome === 'resumed'
              ? '▸'
              : ''}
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
 * every project checked and what came of it, and the counts: the page being worked, how many of
 * its projects are dealt with, and how many are new and changed. The numbers are the running
 * fetch's own, or the latest one's (read every 5 seconds) after a reload.
 */
/** The small pictures on the buttons: play, pause, stop. */
function Icon({ kind }: { kind: 'play' | 'pause' | 'stop' }) {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      {kind === 'play' && <path d="M4 2.5v11l9-5.5z" fill="currentColor" />}
      {kind === 'pause' && <path d="M3.5 2h3v12h-3zM9.5 2h3v12h-3z" fill="currentColor" />}
      {kind === 'stop' && <rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" />}
    </svg>
  )
}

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
  const at = started ? mine.page : saved?.page || saved?.last_page || 0
  const pages = started ? mine.pages : (saved?.total_pages ?? 0)
  const fresh = started ? mine.fresh : (saved?.new ?? 0)
  const changed = started ? mine.changed : (saved?.changed ?? 0)
  // The one bar: how many of this page's projects are dealt with (moving stripes while it runs);
  // before the first page is read, how far down the list the last fetch got.
  const pageSize = started ? mine.pageSize : (saved?.page_size ?? 0)
  const pageDone = started ? mine.pageDone : (saved?.page_done ?? 0)
  const share =
    pageSize > 0 ? Math.min(1, pageDone / pageSize) : pages ? Math.min(1, at / pages) : 0
  const has = started || saved !== null
  // After a stop (or a reload mid-way) a new fetch carries on; after a finished one it starts again.
  const carryOn = mine.finished
    ? false
    : mine.stopped !== null || (saved !== null && !(saved.stopped ?? '').startsWith('Done'))

  const going = mine.running && !mine.paused

  // Stopping it yourself needs no message, and a finished list says so as it is; any other
  // reason (a check, an error) is said.
  const stoppedWords = (reason: string) =>
    reason === 'Stopped by you.' ? '' : reason.startsWith('Done') ? reason : `Stopped: ${reason}`
  const news =
    mine.running || mine.finished
      ? mine.doing
      : mine.stopped
        ? stoppedWords(mine.stopped)
        : saved?.stopped
          ? stoppedWords(saved.stopped)
          : saved?.last_at
            ? `Last news ${ago(saved.last_at)}.`
            : ''
  const reason = mine.stopped ?? saved?.stopped ?? ''
  const stopped = !mine.running && !mine.finished && reason !== '' && !reason.startsWith('Done')

  const stats: [string, string][] = [
    ['Page', pages ? `${number.format(at)} of ${number.format(pages)}` : number.format(at)],
    ['Projects', `${number.format(pageDone)} of ${number.format(pageSize || PAGE_SIZE)}`],
    ['New', number.format(fresh)],
    ['Changed', number.format(changed)],
  ]

  return (
    <section className={styles.panel} aria-label="Fetch from DPWH API">
      <header className={styles.head}>
        <h2>Fetch from DPWH API</h2>
      </header>

      <div className={styles.actions}>
        {!mine.running ? (
          <>
            <button
              type="button"
              className={`${styles.control} ${styles.go}`}
              onClick={() => void startFetch(api)}
            >
              <Icon kind="play" />
              {carryOn ? 'Resume' : 'Fetch'}
            </button>
            <button type="button" className={`${styles.control} ${styles.stop}`} disabled>
              <Icon kind="stop" />
              Stop
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`${styles.control} ${mine.paused ? styles.go : styles.pause}`}
              onClick={() => pauseFetch(!mine.paused)}
            >
              <Icon kind={mine.paused ? 'play' : 'pause'} />
              {mine.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className={`${styles.control} ${styles.stop}`}
              onClick={stopFetch}
            >
              <Icon kind="stop" />
              Stop
            </button>
          </>
        )}
      </div>

      {has && (
        <div className={styles.body} role="group" aria-label="The latest fetch">
          {mine.running && (
            <div
              className={styles.now}
              data-phase={mine.paused ? (mine.holding ? 'paused' : 'waiting') : mine.phase}
            >
              {mine.paused && mine.holding ? (
                <span className={styles.pausedMark} aria-hidden="true">
                  <Icon kind="pause" />
                </span>
              ) : (
                <span className={styles.spinner} aria-hidden="true" />
              )}
              <div>
                <p className={styles.nowTitle}>
                  {mine.paused ? (mine.holding ? 'Paused' : 'Pausing…') : mine.doing}
                </p>
                {mine.paused && (
                  <p className={styles.nowSub}>
                    {mine.holding
                      ? `${mine.doing.replace(/^Paused\.\s*/, '')}. Nothing is sent to DPWH until you press Resume.`
                      : 'Finishing the request already sent to DPWH, then it stops. Nothing new is sent.'}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className={styles.bar} data-live={going ? 'live' : 'idle'} aria-hidden="true">
            <span style={{ width: `${share * 100}%` }} />
          </div>

          <dl className={styles.stats}>
            {stats.map(([label, value]) => (
              <div key={label}>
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

          {mine.activity.length > 0 && (
            <>
              <h3 className={styles.feedTitle}>Activity</h3>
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
