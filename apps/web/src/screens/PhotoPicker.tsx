import { useEffect, useId, useMemo, useRef, useState } from 'react'
import styles from './PhotoPicker.module.css'
import { Busy } from '../components/Busy'

/** The kinds of photo a report takes (the API refuses others). */
const ACCEPT = ['image/jpeg', 'image/png']
/** The longest side a photo is sent at, and its JPEG quality: the API shrinks to the same. */
const LONG_SIDE = 1600
const QUALITY = 0.82

/**
 * A photo as it is sent: upright, at most LONG_SIDE pixels on its longest side, a JPEG of about
 * 0.4 MB, and without the location or anything else the phone wrote into it. A photo the browser
 * can't redraw is sent as chosen; the API cleans it either way.
 */
async function shrink(photo: File): Promise<File> {
  try {
    const image = await createImageBitmap(photo, { imageOrientation: 'from-image' })
    const scale = Math.min(1, LONG_SIDE / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.width * scale)
    canvas.height = Math.round(image.height * scale)
    const context = canvas.getContext('2d')
    if (!context) return photo
    context.fillStyle = '#fff' // a PNG's transparent parts, as a JPEG has no transparency
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, 'image/jpeg', QUALITY),
    )
    if (!blob) return photo
    const name = photo.name.replace(/\.[^.]*$/, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg', lastModified: photo.lastModified })
  } catch {
    return photo
  }
}

/**
 * A report's photos, as many as the reporter likes: a drop area to add them (on phones, the
 * camera or the gallery), each one shown as a thumbnail with its own remove button.
 */
export function PhotoPicker({
  photos,
  onChange,
  onProblem,
}: {
  photos: File[]
  onChange: (photos: File[]) => void
  /** Something couldn't be added (not a photo); null clears it. */
  onProblem: (message: string | null) => void
}) {
  const id = useId()
  const [dragging, setDragging] = useState(false)
  const [adding, setAdding] = useState(false)
  // The photos as they are now, for adding to once the new ones are shrunk.
  const current = useRef(photos)
  useEffect(() => {
    current.current = photos
  }, [photos])
  // Previews of the chosen photos, released when they change.
  const previews = useMemo(() => photos.map((photo) => URL.createObjectURL(photo)), [photos])
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

  const add = async (files: File[]) => {
    const images = files.filter((file) => ACCEPT.includes(file.type))
    onProblem(images.length < files.length ? 'Only JPEG and PNG photos can be added.' : null)
    if (images.length === 0) return
    setAdding(true)
    const shrunk = await Promise.all(images.map(shrink))
    setAdding(false)
    onChange([...current.current, ...shrunk])
  }

  return (
    <div className={styles.picker}>
      <p className={styles.label} id={`${id}-label`}>
        Photos <span className={styles.optional}>(optional · JPEG or PNG)</span>
      </p>
      <ul className={styles.strip} data-empty={photos.length === 0} aria-labelledby={`${id}-label`}>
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
        <li className={styles.addItem}>
          <label
            className={styles.add}
            data-dragging={dragging}
            aria-busy={adding}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              void add(Array.from(event.dataTransfer.files))
            }}
          >
            <input
              type="file"
              accept={ACCEPT.join(',')}
              multiple
              className={styles.input}
              aria-label="Add photos"
              disabled={adding}
              onChange={(event) => {
                void add(Array.from(event.target.files ?? []))
                event.target.value = '' // the same photo can be chosen again after removing it
              }}
            />
            <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden>
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            <span className={styles.addText}>
              <strong>
                {adding ? <Busy>Adding…</Busy> : photos.length === 0 ? 'Add photos' : 'Add more'}
              </strong>
              {photos.length === 0 && <small>Take or choose as many as you like</small>}
            </span>
          </label>
        </li>
      </ul>
    </div>
  )
}
