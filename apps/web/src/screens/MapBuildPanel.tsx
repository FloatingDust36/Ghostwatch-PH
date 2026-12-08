import { useEffect, useState } from 'react'
import type { MapBuildState, StaffApi, StorageState } from '../api/staff'
import { buildSummary, storageSummary } from './mapBuildWords'
import { messageOf } from './projectWords'
import styles from './MapBuildPanel.module.css'

/**
 * The map's files (A19, ADR 0081): publishing shows a project at the next page load, and this
 * folds the published projects into the files themselves, so the page reads less on load.
 */
export function MapBuildPanel({ api }: { api: StaffApi }) {
  const [state, setState] = useState<MapBuildState | null>(null)
  const [storage, setStorage] = useState<StorageState | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    api
      .mapBuild()
      .then((found) => current && setState(found))
      .catch((error) => current && setProblem(messageOf(error)))
    // Storage's fullness is only a line of words: if it cannot be read, the line is left out.
    api
      .storage()
      .then((found) => current && setStorage(found))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [api, reload])

  // While a build runs, its row is read again every few seconds.
  const running = state?.latest?.state === 'running'
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setReload((n) => n + 1), 3000)
    return () => window.clearInterval(timer)
  }, [running])

  const start = async () => {
    setProblem(null)
    try {
      await api.startMapBuild()
      setReload((n) => n + 1)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  const failed = state?.latest?.state === 'failed' ? state.latest.error : null
  return (
    <section className={styles.panel} aria-label="The Map’s Files">
      <div className={styles.words}>
        <h2>The Map’s Files</h2>
        <p role="status">{state ? buildSummary(state) : 'Checking the map’s files…'}</p>
        {storage && <p>{storageSummary(storage)}</p>}
        {(problem ?? failed) && (
          <p className={styles.problem} role="alert">
            {problem ?? `The last build did not finish: ${failed}`}
          </p>
        )}
      </div>
      <button
        type="button"
        className={styles.go}
        disabled={!state || running || state.waiting === 0}
        onClick={() => void start()}
      >
        {running ? 'Building…' : 'Build the Map’s Files'}
      </button>
    </section>
  )
}
