import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { DocType, DraftDocument, StaffApi } from '../api/staff'
import type { Box } from '../ocr/positions'
import { Busy } from '../components/Busy'
import { DocumentLink } from '../components/DocumentLink'
import { useFades } from '../components/useFades'
import { documentName, documentTitle, notReadWords } from '../format/redFlags'
import { messageOf } from './projectWords'
import styles from './DocumentViewer.module.css'
import fade from '../styles/fade.module.css'

/** How many pages are shown of a document the AI read before it said which pages it read. */
const MOST = 8

/** A page to go to; `n` goes up with each press, so the same page can be gone to again. */
export interface PageSpot {
  doc: DraftDocument['doc_type']
  page: number
  /** The lines to mark on it, where a finding's passage is. */
  marks?: Box[]
  n: number
  /** Bring the viewer itself into sight (on a narrow screen it is further down). */
  reveal: boolean
}

/**
 * The reviewed documents, open to be read beside what the AI found in them: one at a time, its
 * pages one under the other, from the same file the review read, with the page in sight named
 * over their foot. A press on a finding brings its page here, with the lines its passage is on marked; a press on a page makes it larger, and
 * the larger page is moved by dragging it.
 */
export function DocumentViewer({
  api,
  contractId,
  documents,
  at,
}: {
  api: StaffApi
  contractId: string
  documents: DraftDocument[]
  at: PageSpot | null
}) {
  // The document picked here, until a later press elsewhere asks for a page.
  const [picked, setPicked] = useState<{ doc: string; after: number } | null>(null)
  const asked = at?.n ?? 0
  const shown =
    picked && picked.after >= asked ? picked.doc : (at?.doc ?? documents[0]?.doc_type ?? '')
  // A document's pages are fetched when it is first shown, then kept.
  const [visited, setVisited] = useState<string[]>([])
  if (shown && !visited.includes(shown)) setVisited([...visited, shown])

  return (
    <section className={styles.viewer} aria-label="Document viewer">
      {documents.length > 1 && (
        <div className={styles.picker} role="group" aria-label="Which document">
          {documents.map((d) => (
            <button
              key={d.doc_type}
              type="button"
              aria-pressed={shown === d.doc_type}
              onClick={() => setPicked({ doc: d.doc_type, after: asked })}
            >
              {documentTitle(d.doc_type)}
            </button>
          ))}
        </div>
      )}
      {documents
        .filter((d) => visited.includes(d.doc_type))
        .map((d) => (
          <Pages
            key={d.doc_type}
            api={api}
            contractId={contractId}
            document={d}
            hidden={d.doc_type !== shown}
            at={at && at.doc === d.doc_type && at.n === asked ? at : null}
          />
        ))}
    </section>
  )
}

function Pages({
  api,
  contractId,
  document: d,
  hidden,
  at,
}: {
  api: StaffApi
  contractId: string
  document: DraftDocument
  hidden: boolean
  at: PageSpot | null
}) {
  const docType = d.doc_type as DocType
  const [pages, setPages] = useState<string[]>([])
  const [end, setEnd] = useState<{ problem: string | null } | null>(null)
  const [drawn, setDrawn] = useState(0)
  const [large, setLarge] = useState<number | null>(null)
  const [inSight, setInSight] = useState(1)
  const scroller = useRef<HTMLDivElement>(null)
  const gone = useRef(0)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const dragged = useRef(false)
  const fades = useFades()
  const hold = useCallback(
    (box: HTMLDivElement | null) => {
      scroller.current = box
      fades(box)
    },
    [fades],
  )
  // The pages the AI read, by their numbers in the document: a long one is read at its start and
  // end and at the pages the AI asked for, and only those are shown. An older review has them all.
  const { read_pages: readPages, pages: pageCount } = d
  const sequence = useMemo(
    () => readPages ?? Array.from({ length: pageCount ?? MOST }, (_, i) => i + 1),
    [readPages, pageCount],
  )
  const total = d.pages ?? (end && !end.problem ? pages.length : null)

  /** The page taking up most of the view. */
  function look() {
    const box = scroller.current
    if (!box) return
    let most = 0
    let found = 1
    box.querySelectorAll<HTMLElement>('[data-page]').forEach((sheet) => {
      const from = Math.max(sheet.offsetTop, box.scrollTop)
      const to = Math.min(sheet.offsetTop + sheet.offsetHeight, box.scrollTop + box.clientHeight)
      if (to - from > most) {
        most = to - from
        found = Number(sheet.dataset.page)
      }
    })
    setInSight(found)
  }

  // A mouse drags the larger page about; touch already does.
  function press(event: PointerEvent<HTMLDivElement>) {
    dragged.current = false
    const box = event.currentTarget
    if (large === null || event.pointerType !== 'mouse' || event.button !== 0) return
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const from = drag.current
    if (!from) return
    if (event.buttons === 0) {
      drag.current = null
      return
    }
    const across = event.clientX - from.x
    const down = event.clientY - from.y
    if (!dragged.current) {
      if (Math.hypot(across, down) < 5) return
      dragged.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    event.currentTarget.scrollLeft = from.left - across
    event.currentTarget.scrollTop = from.top - down
  }

  // One page after another, so the server fetches the file once. A document the AI didn't finish
  // has no page count: its pages are asked for until there are no more.
  useEffect(() => {
    let live = true
    const urls: string[] = []
    void (async () => {
      let problem: string | null = null
      for (const number of sequence) {
        try {
          const blob = await api.documentPage(contractId, docType, number - 1)
          if (!live) return
          urls.push(URL.createObjectURL(blob))
          setPages([...urls])
        } catch (error) {
          if (urls.length === 0 || readPages || pageCount) problem = messageOf(error)
          break
        }
      }
      if (live) setEnd({ problem })
    })()
    return () => {
      live = false
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [api, contractId, docType, sequence, readPages, pageCount])

  // Go to the page asked for, once it and those above it are drawn.
  useEffect(() => {
    const box = scroller.current
    const at_ = at ? sequence.indexOf(at.page) : -1
    if (!at || hidden || !box || gone.current === at.n || at_ < 0 || drawn <= at_) return
    const sheet = box.querySelector<HTMLElement>(`[data-page="${at.page}"]`)
    if (!sheet) return
    gone.current = at.n
    // To the page's top, or to the marked passage, a third of the way down the view.
    const [first] = at.marks ?? []
    box.scrollTop = first
      ? Math.max(sheet.offsetTop + first[1] * sheet.offsetHeight - box.clientHeight / 3, 0)
      : sheet.offsetTop
    if (first) box.scrollLeft = first[0] * sheet.scrollWidth - 16
    if (at.reveal) box.parentElement?.scrollIntoView?.({ block: 'nearest' })
  }, [at, hidden, drawn, sequence])

  return (
    <div className={styles.document} hidden={hidden}>
      <div
        ref={hold}
        className={`${styles.pages} ${fade.fades}`}
        tabIndex={0}
        onScroll={look}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
      >
        {pages.map((url, k) => (
          <figure key={url} data-page={sequence[k]}>
            <button
              type="button"
              className={styles.sheet}
              data-large={large === k}
              aria-pressed={large === k}
              title={large === k ? 'Drag to move, press to make smaller' : 'Make the page larger'}
              onClick={() => {
                if (!dragged.current) setLarge((now) => (now === k ? null : k))
                dragged.current = false
              }}
            >
              <img
                src={url}
                alt={`Page ${sequence[k]} of the ${documentName(docType)}`}
                draggable={false}
                onLoad={() => {
                  setDrawn((now) => Math.max(now, k + 1)) // pages drawn in order, from the first
                  look()
                }}
              />
              {at?.page === sequence[k] &&
                at.marks?.map(([left, top, right, bottom], n) => (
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
            </button>
          </figure>
        ))}
        {!end && (
          <p className={styles.quiet} role="status">
            <Busy>{pages.length ? 'Loading the next page…' : 'Loading the document…'}</Busy>
          </p>
        )}
        {/* The file itself, only where its pages can't all be shown here. */}
        {end?.problem && (
          <div className={styles.beyond}>
            <p className={styles.quiet}>{end.problem}</p>
            <DocumentLink href={d.url} />
          </div>
        )}
        {end && !end.problem && (d.not_read?.length ?? 0) > 0 && (
          <div className={styles.beyond}>
            <p className={styles.quiet}>{notReadWords(d.not_read ?? [], d.pages)}</p>
            <DocumentLink href={d.url}>Open the Whole Document</DocumentLink>
          </div>
        )}
      </div>
      {pages.length > 0 && (
        <p className={styles.which}>
          Page {inSight}
          {total ? ` of ${total}` : ''}
        </p>
      )}
    </div>
  )
}
