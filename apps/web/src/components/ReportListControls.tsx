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
}: {
  query: string
  onQuery: (query: string) => void
  sort: ReportSort
  onSort: (sort: ReportSort) => void
  shown: number
  total: number
}) {
  const id = useId()
  return (
    <div className={styles.controls}>
      <input
        type="search"
        className={styles.search}
        placeholder="Search reports: words, a place, a project ID"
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
        {shown === total
          ? `${total.toLocaleString('en-PH')} ${total === 1 ? 'report' : 'reports'}`
          : `${shown.toLocaleString('en-PH')} of ${total.toLocaleString('en-PH')} reports`}
      </p>
    </div>
  )
}
