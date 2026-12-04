/**
 * Comments under reports and processing findings (ADR 0074): written without an account, public
 * only once a watcher publishes them.
 *
 * SAMPLE DATA, in the dev server only, while the screens are tried by hand: the table and the
 * endpoints come in a later step (docs/plans/2026-12-04-reports-feed.md). Not to be deployed.
 */

/** What a comment is under: one citizen's report, or one project's processing findings. */
export type CommentTarget = `report:${number}` | `project:${string}`

export interface Comment {
  id: string
  target: CommentTarget
  body: string
  published_at: string
}

export const MAX_COMMENT = 500

/** Whether comments can be read and sent here. */
export const commentsOpen: boolean = import.meta.env.DEV

const SAMPLES = [
  'Sample comment: nadaanan ko ito kahapon, wala pa ring gumagawa.',
  'Sample comment: may bagong semento na sa kabilang dulo noong Lunes.',
  'Sample comment: we walk past this every day and it looks the same as last year.',
  'Sample comment: may signboard na pero walang petsa.',
]

/** Between none and four sample comments, the same each time for the same target. */
function samples(target: CommentTarget): Comment[] {
  let sum = 0
  for (const letter of target) sum = (sum * 31 + letter.charCodeAt(0)) % 9973
  return Array.from({ length: sum % 5 }, (_, k) => ({
    id: `${target}:${k}`,
    target,
    body: SAMPLES[(sum + k) % SAMPLES.length],
    published_at: new Date(Date.UTC(2026, 11, 1 + k, 4)).toISOString(),
  }))
}

/** The published comments under these, oldest first. */
export async function publishedComments(targets: CommentTarget[]): Promise<Comment[]> {
  return commentsOpen ? targets.flatMap(samples) : []
}

/** Sends a comment to the watchers. It appears only once one of them publishes it. */
export async function sendComment(target: CommentTarget, body: string): Promise<void> {
  const text = body.trim()
  if (!commentsOpen || !text || text.length > MAX_COMMENT)
    throw new Error(`Your comment under ${target} couldn’t be sent.`)
}
