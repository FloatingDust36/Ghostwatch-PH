import { useNavigate, useSearch } from '@tanstack/react-router'
import { Suspense, use, useCallback, useMemo, useState } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Legend } from '../components/Legend'
import { StatusPanel } from '../components/StatusPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import { TopBar } from '../components/TopBar'
import { DataFormatError, loadPublicData, retryPublicData } from '../data'
import { mappedPoints } from '../map/layers'
import { ProjectMap } from '../map/ProjectMap'
import { COLUMNS_FROM_ZOOM, searchFromView, viewFromSearch, type View } from '../map/view'
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import styles from './MapScreen.module.css'

export function MapScreen() {
  const { theme, toggle } = useTheme()
  const [attempt, setAttempt] = useState(0)
  return (
    <main className={styles.screen}>
      <ErrorBoundary
        key={attempt}
        fallback={(error) => (
          <StatusPanel
            title="The map data couldn’t load"
            action={{
              label: 'Try again',
              onClick: () => {
                retryPublicData()
                setAttempt((n) => n + 1)
              },
            }}
          >
            <p>
              {error instanceof DataFormatError
                ? error.message
                : 'Check your connection and try again.'}
            </p>
          </StatusPanel>
        )}
      >
        <Suspense fallback={<StatusPanel title="Loading the map…" busy />}>
          <MapContent theme={theme} onToggleTheme={toggle} />
        </Suspense>
      </ErrorBoundary>
    </main>
  )
}

function MapContent({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  const data = use(loadPublicData())
  const mapped = useMemo(() => mappedPoints(data.points), [data])
  const search = useSearch({ from: '/' })
  const navigate = useNavigate({ from: '/' })
  // Read the shared link once; after that the map owns the view and writes it back.
  const [initialView] = useState(() => viewFromSearch(search))
  const [zoom, setZoom] = useState(initialView?.zoom ?? 5)

  const onViewChange = useCallback(
    (view: View) => {
      setZoom(view.zoom)
      void navigate({ search: (prev) => ({ ...prev, ...searchFromView(view) }), replace: true })
    },
    [navigate],
  )

  return (
    <>
      <ProjectMap
        mapped={mapped}
        theme={theme}
        initialView={initialView}
        onViewChange={onViewChange}
      />
      <TopBar mock={data.manifest.kind === 'mock'}>
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </TopBar>
      <Legend
        bands={data.manifest.lookups.bands}
        grouped={zoom < COLUMNS_FROM_ZOOM}
        unmapped={data.manifest.counts.unmapped}
      />
    </>
  )
}
