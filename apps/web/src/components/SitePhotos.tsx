import type { PhotoReview } from '../data'
import { shortDate } from '../format/timeline'
import styles from './SitePhotos.module.css'

/** DPWH's photos, each numbered, with its stage and date. `only` shows those numbers alone. */
export function SitePhotos({ review, only }: { review: PhotoReview; only?: Set<number> }) {
  return (
    <div className={styles.pictures}>
      {review.photos.map((photo, k) =>
        only && !only.has(k + 1) ? null : (
          <figure key={photo.url}>
            <img
              src={photo.url}
              alt={`Photo ${k + 1}: ${photo.purpose || 'site'}, ${photo.captured_at.slice(0, 10)}`}
              loading="lazy"
            />
            <figcaption>
              {k + 1} · {photo.purpose || 'photo'}
              {photo.captured_at && ` · ${shortDate(photo.captured_at.slice(0, 10))}`}
            </figcaption>
          </figure>
        ),
      )}
    </div>
  )
}
