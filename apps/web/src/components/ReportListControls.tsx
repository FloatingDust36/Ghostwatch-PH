import { useId } from 'react'
import { SORT_LABELS, type ReportSort } from '../state/reportList'
import styles from './ReportListControls.module.css'

/** A search box and a sort menu above a list of reports. */
export function ReportListControls({
  query,
  onQuery,
  sort,
  onSort,
  shown,
  total,
  count,
  stacked = false,
}: {
  query: string
  onQuery: (query: string) => void
  sort: ReportSort
  onSort: (sort: ReportSort) => void
  shown: number
  total: number
  /** Said in place of "N reports", for a list of something else. */
  count?: string
  /** One under the other (a side column, on a wide window). */
  stacked?: boolean
}) {
  const id = useId()
  return (
    <div className={styles.controls} data-stacked={stacked}>
      <input
        type="search"
        className={styles.search}
        placeholder={
          stacked ? 'Words, place, or ID' : 'Search reports: words, a place, a project ID'
        }
        aria-label="Search reports"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
      />
      <label className={styles.sort} htmlFor={`${id}-sort`}>
        Sort
        <select
          id={`${id}-sort`}
          value={sort}
          onChange={(event) => onSort(event.target.value as ReportSort)}
        >
          {Object.entries(SORT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className={styles.count} aria-live="polite">
        {count ??
          (shown === total
            ? `${total.toLocaleString('en-PH')} ${total === 1 ? 'report' : 'reports'}`
            : `${shown.toLocaleString('en-PH')} of ${total.toLocaleString('en-PH')} reports`)}
      </p>
    </div>
  )
}
