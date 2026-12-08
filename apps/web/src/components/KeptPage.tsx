import { useState } from 'react'
import { API_URL } from '../api/reports'
import type { Box } from '../ocr/positions'
import { Busy } from './Busy'
import styles from './KeptPage.module.css'

/**
 * The page of a document a published finding rests on, from the copy kept with it (ADR 0082),
 * with the passage marked as a marker pen would. Opened on request: the page is not fetched
 * until it is asked for.
 */
export function KeptPage({
  contractId,
  docType,
  page,
  marks = [],
}: {
  contractId: string
  docType: string
  /** From 1. */
  page: number
  marks?: Box[]
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const src = `${API_URL}/documents/${encodeURIComponent(contractId)}/${docType}/pages/${page - 1}`
  return (
    <div className={styles.sheet}>
      {state === 'loading' && (
        <p className={styles.note} role="status">
          <Busy>Loading the page…</Busy>
        </p>
      )}
      {state === 'failed' ? (
        <p className={styles.note} role="alert">
          The page couldn’t load. The link above opens the document itself.
        </p>
      ) : (
        <img
          src={src}
          loading="lazy"
          alt={`Page ${page} of the document, as kept with the finding`}
          onLoad={() => setState('ready')}
          onError={() => setState('failed')}
        />
      )}
      {state === 'ready' &&
        marks.map(([left, top, right, bottom], n) => (
          <span
            key={n}
            className={styles.mark}
            data-testid="passage"
            aria-hidden="true"
            style={{
              left: `${left * 100}%`,
              top: `${top * 100}%`,
              width: `${(right - left) * 100}%`,
              height: `${(bottom - top) * 100}%`,
            }}
          />
        ))}
    </div>
  )
}
