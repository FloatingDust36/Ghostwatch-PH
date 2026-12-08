import { StaffError, type Comparison, type ReviewStatus, type WorkingState } from '../api/staff'

/** How the Import Project list and a project's page word a project's comparison and state. */
export const COMPARISON_LABELS: Record<Comparison, string> = {
  new: 'New',
  changed: 'Changed',
  unchanged: 'Unchanged',
}

export const STATE_LABELS: Record<WorkingState, string> = {
  ready: 'Ready to run',
  queued: 'Waiting to run',
  running: 'Running',
  draft: 'Draft: review it',
  failed: 'Failed',
  published: 'Published',
}

/** How one of the AI's findings stands (the stored values stay `accepted` and `dismissed`). */
export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  new: 'Not checked yet',
  accepted: 'Confirmed',
  dismissed: 'Rejected',
}

/** The buttons that check a finding. */
export const REVIEW_ACTIONS: Record<Exclude<ReviewStatus, 'new'>, string> = {
  accepted: 'Confirm',
  dismissed: 'Reject',
}

/** An administrator's page that looked for runs this recently is running projects. */
const RUNNER_FRESH_MS = 30_000

export function messageOf(error: unknown): string {
  return error instanceof StaffError ? error.message : 'Something went wrong. Please try again.'
}

export const runnerSeen = (seenAt: string | null) =>
  seenAt !== null && Date.now() - new Date(seenAt).getTime() < RUNNER_FRESH_MS
