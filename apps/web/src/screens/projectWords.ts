import { StaffError, type Comparison, type WorkingState } from '../api/staff'

/** How the Import Project list and a project's page word a project's comparison and state. */
export const COMPARISON_LABELS: Record<Comparison, string> = {
  new: 'New',
  changed: 'Changed',
  unchanged: 'Unchanged',
  current: 'On the map',
}

export const STATE_LABELS: Record<WorkingState, string> = {
  ready: 'Ready to run',
  queued: 'Waiting to run',
  running: 'Running',
  draft: 'Draft: review it',
  failed: 'Failed',
  published: 'Published',
}

/** An administrator's page that looked for runs this recently is running projects. */
const RUNNER_FRESH_MS = 30_000

export function messageOf(error: unknown): string {
  return error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'
}

export const runnerSeen = (seenAt: string | null) =>
  seenAt !== null && Date.now() - new Date(seenAt).getTime() < RUNNER_FRESH_MS
