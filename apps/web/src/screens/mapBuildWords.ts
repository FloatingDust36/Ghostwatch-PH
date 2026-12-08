import type { MapBuildState, StorageState } from '../api/staff'
import { shortDate } from '../format/timeline'

const number = new Intl.NumberFormat('en-PH')

/** The words for what is waiting and when the files were last built. */
export function buildSummary(state: MapBuildState): string {
  if (state.latest?.state === 'running') return 'Building the map’s files…'
  const waiting =
    state.waiting === 0
      ? 'Every published project is in the map’s files.'
      : `${number.format(state.waiting)} published ${state.waiting === 1 ? 'project waits' : 'projects wait'} for the next build; the map shows them already.`
  const built = state.built_at ? ` Last built ${shortDate(state.built_at.slice(0, 10))}.` : ''
  return `${waiting}${built} The map’s files are built every day at 3:00 AM, Philippine time.`
}

/** How full Storage is, and what that means for the documents kept with findings. */
export function storageSummary(storage: StorageState): string {
  const percent = Math.round(storage.share * 100)
  const of = `${percent}% of ${Math.round(storage.limit / 1e9)} GB used.`
  return storage.full
    ? `Storage: ${of} Copies of documents are not made now: findings are published with their link only.`
    : `Storage: ${of} Documents with accepted findings are copied until it is 80% full.`
}
