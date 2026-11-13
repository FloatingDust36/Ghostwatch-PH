import { useEffect, useId, useMemo, useState } from 'react'
import styles from './PhotoPicker.module.css'

/** The kinds of photo a report takes (the API refuses others). */
const ACCEPT = ['image/jpeg', 'image/png']

/**
 * A report's photos: a drop area to add them (on phones, the camera or the gallery), each one
 * shown as a thumbnail with its own remove button, up to `max`.
 */
export function PhotoPicker({
  photos,
  onChange,
  max,
  onProblem,
}: {
  photos: File[]
  onChange: (photos: File[]) => void
  max: number
  /** Something couldn't be added (too many, or not a photo); null clears it. */
  onProblem: (message: string | null) => void
}) {
  const id = useId()
  const [dragging, setDragging] = useState(false)
  // Previews of the chosen photos, released when they change.
  const previews = useMemo(() => photos.map((photo) => URL.createObjectURL(photo)), [photos])
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

  const add = (files: File[]) => {
    const images = files.filter((file) => ACCEPT.includes(file.type))
    const room = max - photos.length
    onChange([...photos, ...images.slice(0, room)])
    onProblem(
      images.length < files.length
        ? 'Only JPEG and PNG photos can be added.'
        : images.length > room
          ? `Only ${max} photos can be sent.`
          : null,
    )
  }

  return (
    <div className={styles.picker}>
      <p className={styles.label} id={`${id}-label`}>
        Photos <span className={styles.optional}>(optional, up to {max})</span>
      </p>
      <ul className={styles.grid} aria-labelledby={`${id}-label`}>
        {photos.map((photo, k) => (
          <li key={`${photo.name}-${photo.lastModified}-${k}`} className={styles.thumb}>
            <img src={previews[k]} alt={`Photo ${k + 1}: ${photo.name}`} />
            <button
              type="button"
              className={styles.remove}
              aria-label={`Remove photo ${k + 1}`}
              onClick={() => {
                onChange(photos.filter((_, j) => j !== k))
                onProblem(null)
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </li>
        ))}
        {photos.length < max && (
          <li>
            <label
              className={styles.add}
              data-dragging={dragging}
              onDragOver={(event) => {
                event.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                add(Array.from(event.dataTransfer.files))
              }}
            >
              <input
                type="file"
                accept={ACCEPT.join(',')}
                multiple
                className={styles.input}
                aria-label="Add photos"
                onChange={(event) => {
                  add(Array.from(event.target.files ?? []))
                  event.target.value = '' // the same photo can be chosen again after removing it
                }}
              />
              <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden>
                <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                <circle cx="12" cy="13" r="3.5" />
              </svg>
              <strong>Add photos</strong>
              <small>
                {photos.length === 0
                  ? `Take or choose up to ${max}`
                  : `${max - photos.length} more`}
              </small>
            </label>
          </li>
        )}
      </ul>
      <p className={styles.hint}>
        JPEG or PNG. Where a photo was taken is removed from it before it is stored.
      </p>
    </div>
  )
}
