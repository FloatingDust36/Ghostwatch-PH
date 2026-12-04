import { useSyncExternalStore } from 'react'
import { API_URL } from '../api/reports'
import type { StaffApi } from '../api/staff'

/**
 * Fetching from DPWH, behind one button on the Import Project tab (ADR 0054). The page runs the
 * loop; GhostWatch's own Worker (/dpwh/*) asks DPWH, politely: one request every 2 seconds in all,
 * an honest name, and a full stop at the first answer that isn't DPWH's data.
 *
 *   - read a list page (500 projects), and send it to the API, which says which projects' records
 *     to fetch (never checked, or whose summary has moved) and which of those are likely to differ
 *     from the map's data (not on it, or another status);
 *   - fetch every one of those records, one after another (the likely ones first), and send each
 *     to the API, which keeps it only if it is new or changed (with what changed): it then appears
 *     in the Import Project list;
 *   - read the next list page whenever fewer than KEEP_AHEAD records wait.
 * A full pass is every project's record at one request every 2 seconds (days); it can be stopped
 * and carried on at any time.
 */

/** One line of the live feed: a request sent to DPWH, and what came of it. */
export type Outcome =
  'asking' | 'read' | 'unchanged' | 'new' | 'changed' | 'error' | 'paused' | 'resumed'
export interface Activity {
  id: number
  at: number
  label: string
  detail: string
  outcome: Outcome
}

export interface FetchProgress {
  running: boolean
  /** Pause was pressed: it stops before the next request. */
  paused: boolean
  /** It has stopped (nothing is out or being waited for) and waits to be resumed. */
  holding: boolean
  /** What it is doing now, in plain words. */
  doing: string
  /** Why it stopped (a check, an error, the end), or null while it goes. */
  stopped: string | null
  /** Stopped at the end of the list, not by a problem. */
  finished: boolean
  /** The page of DPWH's list being worked, and how many pages the list has. */
  page: number
  pages: number
  /** Of that page's projects, how many are dealt with (checked, or already checked before). */
  pageDone: number
  pageSize: number
  checked: number
  fresh: number
  changed: number
  /** Between requests, asking DPWH (a request is out), or neither (the ring turns slower between). */
  phase: 'idle' | 'waiting' | 'asking'
  /** The newest requests first, kept short. */
  activity: Activity[]
}

export const PAGE_SIZE = 500
const PACE_MS = 2000
const KEEP_AHEAD = 20

const IDLE: FetchProgress = {
  running: false,
  paused: false,
  holding: false,
  doing: '',
  stopped: null,
  finished: false,
  page: 0,
  pages: 0,
  pageDone: 0,
  pageSize: 0,
  checked: 0,
  fresh: 0,
  changed: 0,
  phase: 'idle',
  activity: [],
}
const FEED_LENGTH = 40
/** A project already in the list that a fetch leaves as it is, in words. */
const MOST_PHOTO_PAGES = 10

interface DpwhImages {
  data?: { images?: unknown[]; pagination?: { totalPages?: number } }
}

const KEPT_WORDS: Record<string, string> = {
  queued: 'waiting to run',
  running: 'running',
  draft: 'in review',
}

let current: FetchProgress = IDLE
const listeners = new Set<() => void>()
let run = 0 // which run is current: an older one stops when this moves on
let pausedNow = false

function show(change: Partial<FetchProgress>) {
  current = { ...current, ...change }
  for (const listener of listeners) listener()
}

export const subscribeFetch = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const fetchSnapshot = (): FetchProgress => current

let seq = 0
/** A request goes into the live feed, asking; `settle` writes what came of it. */
function note(label: string, detail: string): number {
  const id = ++seq
  const line: Activity = { id, at: Date.now(), label, detail, outcome: 'asking' }
  show({ activity: [line, ...current.activity].slice(0, FEED_LENGTH) })
  return id
}
function settle(id: number, outcome: Outcome, detail: string) {
  show({ activity: current.activity.map((a) => (a.id === id ? { ...a, outcome, detail } : a)) })
}

/**
 * Pause or resume. Pausing takes effect before the next request: one already sent to DPWH is
 * answered and dealt with first (`holding` says when it has stopped); nothing new is asked while
 * paused. Resuming goes on with the very next one.
 */
export function pauseFetch(paused: boolean) {
  pausedNow = paused
  show({ paused, doing: paused && !current.holding ? 'Pausing…' : current.doing })
}

export function stopFetch() {
  run++
  pausedNow = false
  show({
    running: false,
    paused: false,
    holding: false,
    phase: 'idle',
    doing: '',
    stopped: 'Stopped by you.',
  })
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

class Stop extends Error {}

type Summary = Record<string, unknown> & { contractId?: string }
interface DpwhList {
  data?: {
    data?: Summary[]
    pagination?: { totalPages?: number; totalCount?: number; hasNext?: boolean }
  }
}

/** Start a fetch, or carry on from where the last one stopped. */
export async function startFetch(api: StaffApi): Promise<void> {
  const mine = ++run
  pausedNow = false
  // The numbers on show stay as they were (a fetch carries on); the rest starts again.
  current = {
    ...IDLE,
    page: current.page,
    pages: current.pages,
    pageDone: current.pageDone,
    pageSize: current.pageSize,
    checked: current.checked,
    fresh: current.fresh,
    changed: current.changed,
    running: true,
    doing: 'Starting…',
  }
  show({})
  const live = () => run === mine

  let key: string
  const gw = async <T>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${API_URL}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GhostWatch-Fetch-Key': key },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      let detail: unknown
      try {
        detail = ((await response.json()) as { detail?: unknown }).detail
      } catch {
        detail = undefined
      }
      throw new Stop(
        typeof detail === 'string' && detail ? detail : `GhostWatch answered ${response.status}.`,
      )
    }
    return (await response.json()) as T
  }

  // One request to DPWH (through our Worker), 2 seconds after the last: its answer (with its line
  // in the live feed, to settle), or a stop.
  let last = 0
  // While paused it stops here, before the next request, and says so in the feed; resuming
  // goes on with that request.
  const hold = async (next: string) => {
    if (!pausedNow || !live()) return
    const detail = `Nothing is sent to DPWH while paused. Next up: ${next}.`
    settle(note('Paused', detail), 'paused', detail)
    show({ holding: true, phase: 'idle', doing: `Paused. Next up: ${next}` })
    while (pausedNow && live()) await sleep(300)
    show({ holding: false })
    if (live()) {
      const again = `Carrying on with ${next}.`
      settle(note('Resumed', again), 'resumed', again)
    }
  }
  const dpwh = async (
    path: string,
    label: string,
    doing?: string,
  ): Promise<{ text: string; json: unknown; entry: number }> => {
    // The wait for the pace is taken in short slices, so a pause pressed during it is heard.
    for (;;) {
      await hold(label)
      if (!live()) throw new Stop('Stopped by you.')
      const wait = last + PACE_MS - Date.now()
      if (wait <= 0) break
      show({ phase: 'waiting' })
      await sleep(Math.min(wait, 250))
    }
    last = Date.now()
    show({ phase: 'asking', ...(doing ? { doing } : {}) })
    const entry = note(label, 'Asking DPWH…')
    const stop = (reason: string) => {
      settle(entry, 'error', reason)
      return new Stop(reason)
    }
    let response: Response
    try {
      response = await fetch(path, { headers: { 'X-GhostWatch-Fetch-Key': key } })
    } catch {
      throw stop('The connection failed. Check it and carry on.')
    }
    const text = await response.text()
    if (!response.ok) {
      let reason = ''
      try {
        reason = (JSON.parse(text) as { stop?: string }).stop ?? ''
      } catch {
        // not ours: below
      }
      throw stop(reason || `The fetch stopped (${response.status}).`)
    }
    return { text, json: JSON.parse(text) as unknown, entry }
  }

  try {
    const started = await api.startFetch()
    key = started.key
    const state = await gw<{
      last_page: number
      page?: number
      page_done?: number
      page_size?: number
      total_pages: number | null
      checked: number
      new: number
      changed: number
    }>('/dpwh/fetch')
    // The page that was being checked is read again, and goes on from its next project (those
    // this fetch already checked are not checked twice); the numbers stay as they were.
    let page = Math.max(1, state.page || state.last_page || 1)
    show({
      page,
      pageDone: state.page_done ?? 0,
      pageSize: state.page_size ?? 0,
      pages: state.total_pages ?? 0,
      checked: state.checked,
      fresh: state.new,
      changed: state.changed,
      doing: 'Reading the list…',
    })

    const queue: { id: string; summary: Summary; page: number }[] = []
    // For each page read: how many projects it holds and how many are dealt with.
    const pageStats = new Map<number, { size: number; done: number }>()
    let hasNext = true
    while (live()) {
      if (queue.length < KEEP_AHEAD && hasNext) {
        const got = await dpwh(
          `/dpwh/list?page=${page}&limit=${PAGE_SIZE}`,
          `List page ${page.toLocaleString('en-PH')}`,
          `Reading page ${page.toLocaleString('en-PH')} of the list…`,
        )
        const listed = got.json as DpwhList
        const summaries = listed.data?.data ?? []
        const pagination = listed.data?.pagination ?? {}
        const answer = await gw<{ fetch: string[]; likely: string[]; done: number }>(
          '/dpwh/fetch/page',
          {
            page,
            total_pages: pagination.totalPages ?? 0,
            total_projects: pagination.totalCount ?? 0,
            projects: summaries,
          },
        )
        const byId = new Map(summaries.map((s) => [String(s.contractId).toUpperCase(), s]))
        // The likely ones first, then the rest of the page.
        const ordered = [
          ...answer.likely,
          ...answer.fetch.filter((id) => !answer.likely.includes(id)),
        ]
        let wanted = 0
        for (const id of ordered) {
          const summary = byId.get(id)
          if (summary) {
            queue.push({ id, summary, page })
            wanted++
          }
        }
        // Those this fetch already checked (before it was stopped) count as dealt with at once.
        pageStats.set(page, { size: summaries.length, done: summaries.length - wanted })
        hasNext = Boolean(pagination.hasNext)
        settle(
          got.entry,
          'read',
          `${summaries.length.toLocaleString('en-PH')} ${summaries.length === 1 ? 'project' : 'projects'} · ${answer.fetch.length.toLocaleString('en-PH')} to check`,
        )
        const first = pageStats.get(page)!
        // Until a record of this page is being checked, the tiles show the page just read.
        if (!queue.some((q) => q.page !== page)) {
          show({ page, pageDone: first.done, pageSize: first.size })
        }
        show({ pages: pagination.totalPages ?? current.pages })
        page += 1
        continue
      }
      const next = queue.shift()
      if (!next) break
      const mineStats = pageStats.get(next.page)!
      show({ page: next.page, pageDone: mineStats.done, pageSize: mineStats.size })
      const whole = await dpwh(
        `/dpwh/record/${encodeURIComponent(next.id)}`,
        next.id,
        `Checking ${next.id}…`,
      )
      try {
        const result = await gw<{ comparison: string; changes?: string[]; kept?: string }>(
          '/dpwh/fetch/record',
          {
            summary: next.summary,
            answer: whole.text,
            page: next.page,
            page_done: mineStats.done + 1,
            page_size: mineStats.size,
          },
        )
        settle(
          whole.entry,
          result.comparison === 'new' || result.comparison === 'changed'
            ? result.comparison
            : 'unchanged',
          result.kept
            ? `Already in the list (${KEPT_WORDS[result.kept] ?? result.kept})`
            : result.changes?.length
              ? result.changes.join(' · ')
              : 'Matches the map',
        )
        // A listed project's photo list too, for its run to review (ADR 0069): every page.
        const listed = result.comparison === 'new' || result.comparison === 'changed'
        const record = whole.json as { data?: { imageSummary?: { totalImages?: number } } }
        if (listed && !result.kept) {
          const images: unknown[] = []
          let pages = record.data?.imageSummary?.totalImages ? 1 : 0
          for (let n = 1; n <= Math.min(pages, MOST_PHOTO_PAGES); n++) {
            const got = await dpwh(
              `/dpwh/images/${encodeURIComponent(next.id)}?page=${n}`,
              `${next.id} photos`,
              `Reading the photo list of ${next.id}…`,
            )
            const answer = got.json as DpwhImages
            images.push(...(answer.data?.images ?? []))
            pages = answer.data?.pagination?.totalPages ?? pages
            settle(got.entry, 'read', `Photo list, page ${n} of ${pages}`)
          }
          await gw('/dpwh/fetch/photos', { contract_id: next.id, images })
        }
        mineStats.done++
        show({
          pageDone: mineStats.done,
          checked: current.checked + 1,
          fresh: current.fresh + (result.comparison === 'new' ? 1 : 0),
          changed: current.changed + (result.comparison === 'changed' ? 1 : 0),
        })
      } catch (error) {
        if (error instanceof Stop && /key|401/i.test(error.message)) throw error
        settle(whole.entry, 'error', error instanceof Error ? error.message : 'Not kept')
        mineStats.done++
        show({
          pageDone: mineStats.done,
          doing: `${next.id}: ${error instanceof Error ? error.message : 'not kept'}`,
        })
        await sleep(1500)
      }
    }
    if (live()) {
      try {
        await gw('/dpwh/fetch/stop', { reason: 'Done: the list has been read.' })
      } catch {
        // the finish is shown here either way
      }
      show({
        running: false,
        phase: 'idle',
        finished: true,
        stopped: null,
        doing: `Done: ${current.checked.toLocaleString('en-PH')} checked, ${current.fresh.toLocaleString('en-PH')} new and ${current.changed.toLocaleString('en-PH')} changed are in the list.`,
      })
    }
  } catch (error) {
    if (!live()) return
    const reason = error instanceof Error ? error.message : 'Something went wrong.'
    try {
      if (key!) await gw('/dpwh/fetch/stop', { reason: reason.slice(0, 300) })
    } catch {
      // best effort
    }
    show({
      running: false,
      paused: false,
      holding: false,
      phase: 'idle',
      doing: '',
      stopped: reason,
    })
  }
}

/** The fetch's progress, for whatever shows it. */
export const useFetchProgress = (): FetchProgress =>
  useSyncExternalStore(subscribeFetch, fetchSnapshot)
