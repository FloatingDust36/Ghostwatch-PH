import { useSyncExternalStore } from 'react'
import { StatusPanel } from '../components/StatusPanel'
import { progressSnapshot, subscribeProgress } from '../data'
import styles from './MapLoading.module.css'

const number = new Intl.NumberFormat('en-PH')
const mb = (bytes: number) => (bytes / 1e6).toFixed(1)

/**
 * The map's loading screen: what is being fetched, and how far along it is, from the bytes
 * actually received. Before the sizes are known, the bar sweeps instead of filling.
 */
export function MapLoading() {
  const p = useSyncExternalStore(subscribeProgress, progressSnapshot)
  const received = p.started > 0 && p.finished === p.started
  const share = p.total ? Math.min(1, p.loaded / p.total) : null
  const what = p.projects ? `${number.format(p.projects)} projects` : 'the projects'
  const step = received
    ? 'Drawing the map…'
    : p.started > 0
      ? `Downloading ${what}`
      : 'Getting the records ready…'
  return (
    <StatusPanel title="Loading the map…" busy>
      <div className={styles.progress}>
        <div
          className={styles.track}
          role="progressbar"
          aria-label="Map data downloaded"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={share === null ? undefined : Math.round(share * 100)}
        >
          <span
            className={styles.fill}
            data-sweep={share === null || received}
            style={share === null || received ? undefined : { width: `${share * 100}%` }}
          />
        </div>
        <p className={styles.step}>
          <span>{step}</span>
          {p.total !== null && !received && (
            <span className={styles.amount}>
              {mb(p.loaded)} of {mb(p.total)} MB
            </span>
          )}
        </p>
      </div>
    </StatusPanel>
  )
}
