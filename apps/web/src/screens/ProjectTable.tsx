import { useEffect, useMemo, useState } from 'react'
import type { PublicData } from '../data'
import { pesoShort } from '../format/record'
import { redFlagKinds } from '../format/redFlags'
import {
  DEFAULT_SORT,
  page,
  PAGE_SIZE,
  placeText,
  sortRows,
  tableRows,
  type Sort,
  type SortKey,
} from '../state/table'
import styles from './ProjectTable.module.css'
import { Busy } from '../components/Busy'

const number = new Intl.NumberFormat('en-PH')

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: 'id', label: 'Contract ID' },
  { key: 'description', label: 'Description' },
  { key: 'place', label: 'Where' },
  { key: 'category', label: 'Category' },
  { key: 'status', label: 'Status' },
  { key: 'amount', label: 'Contract amount', numeric: true },
  { key: 'redFlags', label: 'Red flags', numeric: true },
]

/**
 * The same projects as the map, as a table: the active filters apply, every column sorts, and a
 * row opens the project's card. For people who find the map too busy.
 */
export function ProjectTable({
  data,
  keep,
  onOpen,
  open = null,
}: {
  data: PublicData
  /** The filters' result (one flag per project), or null with no filter on. */
  keep: Uint8Array | null
  onOpen: (index: number) => void
  /** The project whose card is open: the table moves aside for the card, its row marked. */
  open?: number | null
}) {
  const { projects, sites, places, manifest } = data
  const [text, setText] = useState<{ ids: readonly string[]; descriptions: readonly string[] }>()
  useEffect(() => {
    let cancelled = false
    void Promise.all([data.ids(), data.descriptions()]).then(([ids, descriptions]) => {
      if (!cancelled) setText({ ids, descriptions })
    })
    return () => {
      cancelled = true
    }
  }, [data])

  const placeNames = useMemo(
    () => Array.from({ length: projects.count }, (_, i) => placeText(places, sites, i)),
    [places, sites, projects],
  )
  const categories = useMemo(
    () => Array.from(projects.categoryGroup, (g) => manifest.lookups.category_groups[g]),
    [projects, manifest],
  )
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
  // The page, remembered with the list it belongs to: a new list or order starts at the first page.
  const [paging, setPaging] = useState<{ rows?: Uint32Array; sort?: Sort; n: number }>({ n: 0 })
  const rows = useMemo(() => tableRows(projects.count, keep), [projects, keep])
  const sorted = useMemo(
    () =>
      text ? sortRows(rows, sort, { ...text, places: placeNames, categories, projects }) : null,
    [rows, sort, text, placeNames, categories, projects],
  )
  // Back to the first page whenever the list or its order changes.

  const sortBy = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, descending: !current.descending }
        : { key, descending: key === 'amount' || key === 'redFlags' },
    )

  const pageNumber = paging.rows === rows && paging.sort === sort ? paging.n : 0
  const setPageNumber = (change: (n: number) => number) =>
    setPaging({ rows, sort, n: change(pageNumber) })

  if (!sorted || !text) {
    return (
      <section
        className={styles.panel}
        data-beside={open !== null}
        aria-label="Projects as a table"
        aria-busy
      >
        <p className={styles.note}>
          <Busy>Loading the projects…</Busy>
        </p>
      </section>
    )
  }
  const shown = page(sorted, pageNumber)
  const first = Math.min(pageNumber, shown.pages - 1) * PAGE_SIZE
  return (
    <section className={styles.panel} data-beside={open !== null} aria-label="Projects as a table">
      <p className={styles.note} data-testid="table-count">
        {number.format(sorted.length)} {sorted.length === 1 ? 'project' : 'projects'}
        {keep ? ' match the filters' : ''}
        {sorted.length > 0 &&
          ` · showing ${number.format(first + 1)}–${number.format(first + shown.rows.length)}`}
      </p>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              {COLUMNS.map(({ key, label, numeric }) => (
                <th
                  key={key}
                  scope="col"
                  className={numeric ? styles.numeric : undefined}
                  aria-sort={
                    sort.key === key ? (sort.descending ? 'descending' : 'ascending') : undefined
                  }
                >
                  <button type="button" className={styles.sort} onClick={() => sortBy(key)}>
                    {label}
                    <span aria-hidden className={styles.arrow}>
                      {sort.key === key ? (sort.descending ? '↓' : '↑') : ''}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from(shown.rows, (i) => {
              const kinds = redFlagKinds(projects.redFlags[i])
              return (
                <tr
                  key={i}
                  onClick={() => onOpen(i)}
                  className={styles.row}
                  aria-current={i === open || undefined}
                >
                  <td>
                    <button
                      type="button"
                      className={styles.open}
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpen(i)
                      }}
                    >
                      {text.ids[i]}
                    </button>
                  </td>
                  <td className={styles.description}>{text.descriptions[i]}</td>
                  <td>{placeNames[i] || <span className={styles.missing}>Not recorded</span>}</td>
                  <td>{categories[i]}</td>
                  <td>{manifest.lookups.statuses[projects.status[i]]}</td>
                  <td className={styles.numeric}>{pesoShort(projects.award[i])}</td>
                  <td className={styles.numeric}>
                    <span className={styles.flags}>
                      <i className={styles.swatch} data-band={projects.band[i]} aria-hidden />
                      {kinds === 0 ? 'None' : kinds}
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {shown.pages > 1 && (
        <nav className={styles.pager} aria-label="Pages">
          <button
            type="button"
            className={styles.pageButton}
            disabled={pageNumber === 0}
            onClick={() => setPageNumber((n) => n - 1)}
          >
            Previous
          </button>
          <span>
            Page {number.format(Math.min(pageNumber, shown.pages - 1) + 1)} of{' '}
            {number.format(shown.pages)}
          </span>
          <button
            type="button"
            className={styles.pageButton}
            disabled={pageNumber >= shown.pages - 1}
            onClick={() => setPageNumber((n) => n + 1)}
          >
            Next
          </button>
        </nav>
      )}
      <p className={styles.disclaimer}>
        Red flags show where a closer look is warranted. They are not findings of wrongdoing.
      </p>
    </section>
  )
}

export type View = 'map' | 'table' | 'reports'

const VIEWS: { view: View; label: string }[] = [
  { view: 'map', label: 'Map' },
  { view: 'table', label: 'Table' },
  { view: 'reports', label: 'Reports' },
]

/** The Map / Table / Reports switch in the top bar. */
export function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <div className={styles.switch} role="group" aria-label="View">
      {VIEWS.map((v) => (
        <button
          key={v.view}
          type="button"
          aria-pressed={view === v.view}
          onClick={() => onChange(v.view)}
        >
          {v.label}
        </button>
      ))}
    </div>
  )
}
