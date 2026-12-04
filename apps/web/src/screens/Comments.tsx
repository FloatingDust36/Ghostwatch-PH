import { useId, useState, type FormEvent } from 'react'
import {
  commentsOpen,
  MAX_COMMENT,
  sendComment,
  type Comment,
  type CommentTarget,
} from '../api/comments'
import { shortDate } from '../format/timeline'
import styles from './Comments.module.css'
import { PersonIcon } from './PostParts'

/** How many show before "View All". */
const LATEST = 2

/**
 * The comments under a post, and the box to write one. A new comment doesn't join them: it waits
 * for a watcher to publish it (ADR 0074).
 */
export function Comments({ target, comments }: { target: CommentTarget; comments: Comment[] }) {
  const id = useId()
  const [all, setAll] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  if (!commentsOpen) return null

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    setSaid(null)
    try {
      await sendComment(target, text)
      setText('')
      setSaid({ ok: true, words: 'Sent. It appears once a watcher publishes it.' })
    } catch {
      setSaid({ ok: false, words: 'Your comment couldn’t be sent. Please try again.' })
    } finally {
      setSending(false)
    }
  }
  const shown = all ? comments : comments.slice(-LATEST)

  return (
    <div className={styles.comments}>
      {comments.length > LATEST && (
        <button type="button" className={styles.all} onClick={() => setAll((a) => !a)}>
          {all ? 'Show Fewer Comments' : `View All ${comments.length} Comments`}
        </button>
      )}
      {shown.length > 0 && (
        <ul aria-label="Comments">
          {shown.map((comment) => (
            <li key={comment.id}>
              <span className={styles.avatar}>
                <PersonIcon />
              </span>
              <div>
                <p>
                  <strong>Anonymous</strong>
                  <time dateTime={comment.published_at}>
                    {shortDate(comment.published_at.slice(0, 10))}
                  </time>
                </p>
                <p className={styles.body}>{comment.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className={styles.write} onSubmit={(event) => void send(event)}>
        <span className={styles.avatar}>
          <PersonIcon />
        </span>
        <div className={styles.box}>
          <label className={styles.hidden} htmlFor={id}>
            Write a comment
          </label>
          <input
            id={id}
            value={text}
            maxLength={MAX_COMMENT}
            placeholder="Write a comment…"
            autoComplete="off"
            onChange={(event) => {
              setText(event.target.value)
              setSaid(null)
            }}
          />
          {text.length > MAX_COMMENT - 100 && (
            <span className={styles.left}>{MAX_COMMENT - text.length}</span>
          )}
          <button type="submit" disabled={!text.trim() || sending}>
            Post
          </button>
        </div>
      </form>
      <p className={styles.said} data-ok={said?.ok} role="status">
        {said?.words}
      </p>
    </div>
  )
}
