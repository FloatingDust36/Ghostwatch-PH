import type { ReportSort } from '../state/reportList'

/** The two kinds of report, listed apart. */
export type Kind = 'citizen' | 'processing'

export const KINDS: { key: Kind; name: string; none: string }[] = [
  { key: 'citizen', name: 'Citizen Reports', none: 'No reports published yet.' },
  { key: 'processing', name: 'Processing Findings', none: 'No processing findings published yet.' },
]

/** How many posts the feed shows at first, and each "Show More" adds. */
export const PAGE = 20

/** Where a visitor was in the Reports feed. */
export interface FeedSpot {
  /** The kind picked, for the search it was picked under. */
  picked: { kind: Kind; query: string } | null
  sort: ReportSort
  shown: number
  /** How far down, in the search it was scrolled under. */
  scroll: { top: number; query: string }
}

/** Keeps that place while the feed is away, for the screen that shows it. */
export function feedMemory() {
  let spot: FeedSpot = { picked: null, sort: 'newest', shown: PAGE, scroll: { top: 0, query: '' } }
  return {
    read: () => spot,
    keep: (change: Partial<FeedSpot>) => {
      spot = { ...spot, ...change }
    },
  }
}

export type FeedMemory = ReturnType<typeof feedMemory>

/** The visitor's own published report (from the track page) goes first. */
export const mineFirst = <T extends { report_id: number }>(reports: T[], mine?: number) =>
  [...reports].sort((a, b) => Number(b.report_id === mine) - Number(a.report_id === mine))
