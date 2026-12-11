import type { ReportSort } from '../state/reportList'

/** How many posts the feed shows at first, and each "Show More" adds. */
export const PAGE = 20

/** Where a visitor was in the Reports feed. */
export interface FeedSpot {
  sort: ReportSort
  shown: number
  /** How far down, in the search it was scrolled under. */
  scroll: { top: number; query: string }
}

/** Keeps that place while the feed is away, for the screen that shows it. */
export function feedMemory() {
  let spot: FeedSpot = { sort: 'newest', shown: PAGE, scroll: { top: 0, query: '' } }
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
