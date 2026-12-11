import { useState } from 'react'
import type { Comment } from '../api/comments'
import type { ProcessingReport } from '../api/processing'
import { DocumentLink } from '../components/DocumentLink'
import { KeptPage } from '../components/KeptPage'
import { SitePhotos } from '../components/SitePhotos'
import type { PhotoReview } from '../data'
import type { Box } from '../ocr/positions'
import { documentTitle, notReadWords } from '../format/redFlags'
import { shortDate } from '../format/timeline'
import styles from './AiFindings.module.css'
import { Comments } from './Comments'

/** One finding, whichever review it came from. */
interface Item {
  key: string
  /** Where it was found, and the document to open when it is one. */
  source: string
  url?: string
  /** Which pages of a long document were not read, when some were not. */
  notRead?: string
  title: string
  why: string
  quote?: string | null
  /** The page of the kept copy to show, with the passage's lines marked on it. */
  kept?: { contractId: string; docType: string; page: number; marks?: Box[] }
  /** What it rests on: each record field or page, with its value. */
  facts: string[][]
  photos?: { review: PhotoReview; only: Set<number> }
}

function itemsOf({ contract_id, record, photos, documents }: ProcessingReport): Item[] {
  return [
    ...documents.flatMap((d) =>
      d.red_flags.map((f) => ({
        key: f.key,
        source: `${documentTitle(d.doc_type)}, Page ${f.page}`,
        url: d.url,
        notRead: d.facts?.not_read?.length
          ? notReadWords(d.facts.not_read, d.facts.pages)
          : undefined,
        title: f.title,
        why: f.why,
        quote: f.quote,
        kept: d.copy
          ? { contractId: contract_id, docType: d.doc_type, page: f.page, marks: f.marks }
          : undefined,
        facts: f.fields.map((x) => [x.path, x.value]),
      })),
    ),
    ...(photos?.findings ?? []).map((f) => ({
      key: f.key,
      source: 'Photo Review',
      title: f.title,
      why: f.why,
      facts: [],
      photos: { review: photos!, only: new Set(f.photos) },
    })),
    ...record.map((f) => ({
      key: f.key,
      source: 'AI Review of the Record',
      title: f.title,
      why: f.why,
      facts: f.fields.map((x) => [x.path, x.value]),
    })),
  ]
}

/**
 * What the AI found in one project and a watcher accepted, on the project's card (ADR 0096): each
 * finding with what it rests on, the first shown and the rest on request, and the comments on them.
 */
export function AiFindings({
  report,
  comments,
}: {
  report: ProcessingReport
  comments: Comment[]
}) {
  const [all, setAll] = useState(false)
  const items = itemsOf(report)
  const more = items.length - 1
  return (
    <div className={styles.found}>
      <p className={styles.note}>
        Found by AI and confirmed by a watcher on {shortDate(report.published_at.slice(0, 10))}.
      </p>
      <ul className={styles.findings} aria-label="AI findings">
        {(all ? items : items.slice(0, 1)).map((item) => (
          <Finding key={item.key} item={item} />
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? 'Show Fewer Findings' : `Show ${more} More ${more === 1 ? 'Finding' : 'Findings'}`}
        </button>
      )}
      <Comments target={`project:${report.contract_id}`} comments={comments} />
    </div>
  )
}

function Finding({ item }: { item: Item }) {
  const rests = item.quote || item.facts.length > 0
  return (
    <li>
      <strong>{item.title}</strong>
      <p>{item.why}</p>
      <div className={styles.source}>
        <span>{item.source}</span>
        {item.url && <DocumentLink href={item.url} />}
      </div>
      {item.notRead && <p className={styles.credit}>{item.notRead}</p>}
      {item.photos && (
        <>
          <SitePhotos review={item.photos.review} only={item.photos.only} />
          <p className={styles.credit}>Photos: DPWH Transparency Portal.</p>
        </>
      )}
      {item.kept && (
        <details className={styles.rests}>
          <summary>See the Page</summary>
          <KeptPage {...item.kept} />
        </details>
      )}
      {rests && (
        <details className={styles.rests}>
          <summary>What It Rests On</summary>
          {item.quote && <q>{item.quote}</q>}
          {item.facts.length > 0 && (
            <dl>
              {item.facts.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </details>
      )}
    </li>
  )
}
