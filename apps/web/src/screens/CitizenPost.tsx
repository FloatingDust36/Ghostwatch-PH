import type { ReactNode } from 'react'
import type { Comment } from '../api/comments'
import { photoUrl, type PublishedReport } from '../api/feed'
import { shortDate } from '../format/timeline'
import { Comments } from './Comments'
import { PostHead } from './PostParts'
import styles from './Posts.module.css'

/** A citizen's published report as a post: anonymous, as it was sent. */
export function CitizenPost({
  report,
  comments,
  yours = false,
  preview,
}: {
  report: PublishedReport
  comments: Comment[]
  /** The visitor's own report, come from the track page. */
  yours?: boolean
  /** The project it is about (left out where the project is already named). */
  preview?: ReactNode
}) {
  const when = shortDate(report.published_at.slice(0, 10))
  return (
    <li className={styles.post} data-yours={yours}>
      <PostHead by="Anonymous" line={`${report.place_name ?? 'Place not named'} · ${when}`}>
        {yours && <span className={styles.yours}>Your report</span>}
      </PostHead>
      <p className={styles.body}>{report.body}</p>
      {report.photo_paths.length > 0 && (
        <div className={styles.photos}>
          {report.photo_paths.map((path, k) => (
            <a key={path} href={photoUrl(path)} target="_blank" rel="noreferrer">
              <img src={photoUrl(path)} alt={`Photo ${k + 1} with this report`} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {preview}
      <Comments target={`report:${report.report_id}`} comments={comments} />
    </li>
  )
}
