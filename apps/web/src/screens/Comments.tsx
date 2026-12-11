import { useId, useState, type FormEvent } from 'react'
import { Notice } from '../components/Notice'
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
  const [sent, setSent] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!commentsOpen) return null

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    setSent(false)
    setFailed(false)
    try {
      await sendComment(target, text)
      setText('')
      setSent(true)
    } catch {
      setFailed(true)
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
              setFailed(false)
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
      {failed && (
        <p className={styles.failed} role="alert">
          Your comment couldn’t be sent. Please try again.
        </p>
      )}
      <Notice
        message={sent ? 'Sent. It appears once a watcher publishes it.' : null}
        onDone={() => setSent(false)}
      />
    </div>
  )
}
