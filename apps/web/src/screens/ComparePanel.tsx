import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { StaffError, type RecordComparison, type StaffApi } from '../api/staff'
import { fold, lineDiff, linesOf } from '../format/diff'
import styles from './ComparePanel.module.css'

/** Plain names for the columns a person is most likely to look for; the rest show their own name. */
const LABELS: Record<string, string> = {
  status: 'Status',
  progress: 'Progress',
  budget: 'Budget',
  amountPaid: 'Amount paid',
  awardAmount: 'Contract amount',
  abc: 'Approved budget for the contract',
  contractor: 'Contractor',
  startDate: 'Start date',
  completionDate: 'Completion date',
  contractEffectivityDate: 'Effectivity date',
  dateOfAward: 'Award date',
  components: 'Components (places)',
  bidders: 'Bidders',
  coordinates: 'Coordinates',
  winnerNames: 'Winner',
  description: 'Description',
  latitude: 'Latitude',
  longitude: 'Longitude',
  contractAgreement: 'Contract agreement',
  noticeOfAward: 'Notice of award',
  noticeToProceed: 'Notice to proceed',
  advertisement: 'Advertisement',
  programOfWork: 'Program of work',
  engineeringDesign: 'Engineering design',
}

type Field = { key: string; before: unknown; after: unknown; differs: boolean }

/** One column: the single value when it is the same, or the map's lines struck and DPWH's added. */
function FieldView({ field, onMap }: { field: Field; onMap: boolean }) {
  const { before, after, diff } = useMemo(() => {
    const was = linesOf(field.before)
    const now = linesOf(field.after)
    return { before: was, after: now, diff: fold(lineDiff(onMap ? was : [], now)) }
  }, [field.before, field.after, onMap])
  const scalar = before.length === 1 && after.length === 1
  const [open, setOpen] = useState<Set<number>>(new Set())
  return (
    <article className={styles.field} data-differs={field.differs}>
      <h3>
        {LABELS[field.key] ?? field.key}
        {LABELS[field.key] && <code>{field.key}</code>}
      </h3>
      {!field.differs && onMap ? (
        <pre className={styles.plain}>{after.join('\n')}</pre>
      ) : scalar && onMap ? (
        <div className={styles.pair}>
          <p className={styles.was}>
            <span aria-hidden="true">−</span>
            <span className={styles.value}>{before[0]}</span>
            <span className={styles.source}>the map</span>
          </p>
          <p className={styles.now}>
            <span aria-hidden="true">+</span>
            <span className={styles.value}>{after[0]}</span>
            <span className={styles.source}>DPWH Now</span>
          </p>
        </div>
      ) : (
        <pre className={styles.diff}>
          {diff.map((line, index) =>
            line.kind === 'fold' ? (
              open.has(index) ? null : (
                <button
                  key={index}
                  type="button"
                  className={styles.fold}
                  onClick={() => setOpen((old) => new Set(old).add(index))}
                >
                  ⋯ {line.count} unchanged {line.count === 1 ? 'line' : 'lines'}
                </button>
              )
            ) : (
              <span key={index} data-kind={onMap ? line.kind : 'plain'}>
                <i aria-hidden="true">
                  {!onMap ? ' ' : line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
                </i>
                {line.text}
              </span>
            ),
          )}
        </pre>
      )}
    </article>
  )
}

/**
 * The changes in one fetched project: the record the map was built from beside the record DPWH
 * gave now, each written the one way the fingerprint reads it. Fields that differ come first, each
 * with the map's value struck and DPWH's added (long lists as a line-by-line diff); the rest can
 * be shown too. Slides in from the right, over the list, and closes with Esc, its ✕, or a click
 * outside it.
 */
export function ComparePanel({
  api,
  contractId,
  onClose,
  onViewJson,
}: {
  api: StaffApi
  contractId: string
  onClose: () => void
  /** Open the record DPWH answered, as JSON, in a new tab. */
  onViewJson: () => void
}) {
  const [data, setData] = useState<RecordComparison | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let live = true
    api
      .comparison(contractId)
      .then((value) => live && setData(value))
      .catch((error: unknown) => {
        if (live) setProblem(error instanceof StaffError ? error.message : 'Couldn’t load it.')
      })
    return () => {
      live = false
    }
  }, [api, contractId])

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  const fields: Field[] = useMemo(
    () =>
      data
        ? Object.keys(data.dpwh).map((key) => ({
            key,
            before: data.map?.[key],
            after: data.dpwh[key],
            differs: data.differs.includes(key),
          }))
        : [],
    [data],
  )
  const shown = data?.on_map && !all ? fields.filter((f) => f.differs) : fields

  return createPortal(
    <div className={styles.layer}>
      <button
        type="button"
        className={styles.backdrop}
        aria-label="Close the changes"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside className={styles.panel} role="dialog" aria-label={`Changes in ${contractId}`}>
        <header className={styles.head}>
          <div>
            <p className={styles.kicker}>Changes</p>
            <h2>{contractId}</h2>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Close the changes"
          >
            ✕
          </button>
        </header>

        <button type="button" className={styles.openProject} onClick={onViewJson}>
          View DPWH’s JSON
          <span aria-hidden="true">↗</span>
        </button>

        {problem && <p className={styles.problem}>{problem}</p>}
        {!data && !problem && (
          <div className={styles.loading} aria-label="Loading the comparison">
            <span />
            <span />
            <span />
          </div>
        )}

        {data && (
          <>
            <p className={styles.summary}>
              {data.on_map ? (
                data.differs.length ? (
                  <>
                    <strong>{data.differs.length}</strong> of {fields.length} fields differ from the
                    map’s data.
                  </>
                ) : (
                  'No field differs from the map’s data.'
                )
              ) : (
                'This project isn’t in the map’s data: DPWH’s record, in full.'
              )}
            </p>
            {data.on_map && (
              <div className={styles.bar}>
                <div className={styles.legend} aria-hidden="true">
                  <span data-side="was">the map</span>
                  <span data-side="now">DPWH Now</span>
                </div>
                <div className={styles.switch} role="group" aria-label="Which fields">
                  <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
                    Changed
                  </button>
                  <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
                    All Fields
                  </button>
                </div>
              </div>
            )}
            <div className={styles.fields}>
              {shown.map((field) => (
                <FieldView key={field.key} field={field} onMap={data.on_map} />
              ))}
            </div>
          </>
        )}
      </aside>
    </div>,
    document.body,
  )
}
