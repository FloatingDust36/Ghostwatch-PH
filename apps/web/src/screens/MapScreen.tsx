import { useNavigate, useSearch } from '@tanstack/react-router'
import { Suspense, use, useCallback, useEffect, useMemo, useState } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Legend } from '../components/Legend'
import { Notice } from '../components/Notice'
import { StatusPanel } from '../components/StatusPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import { TopBar } from '../components/TopBar'
import { DataFormatError, loadPublicData, retryPublicData, type PublicData } from '../data'
import { CenterPin } from '../map/CenterPin'
import { mappedPoints } from '../map/layers'
import { BarangayIndex, describePlace, type PlaceLookup } from '../map/places'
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
  const [view, setView] = useState<View | null>(null)
  const [moving, setMoving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const lookup = usePlaceLookup(data)

  const onViewChange = useCallback(
    (next: View) => {
      setView(next)
      setMoving(false)
      void navigate({ search: (prev) => ({ ...prev, ...searchFromView(next) }), replace: true })
    },
    [navigate],
  )
  const onMoveStart = useCallback(() => setMoving(true), [])
  const clearNotice = useCallback(() => setNotice(null), [])

  const place = useMemo(
    () => (view && lookup ? describePlace(lookup, view.longitude, view.latitude, view.zoom) : null),
    [view, lookup],
  )
  const zoom = view?.zoom ?? initialView?.zoom ?? 5

  return (
    <>
      <ProjectMap
        mapped={mapped}
        theme={theme}
        initialView={initialView}
        onMoveStart={onMoveStart}
        onViewChange={onViewChange}
        onNotice={setNotice}
      />
      <CenterPin lifted={moving} place={place} />
      <TopBar mock={data.manifest.kind === 'mock'}>
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </TopBar>
      <Legend
        bands={data.manifest.lookups.bands}
        grouped={zoom < COLUMNS_FROM_ZOOM}
        unmapped={data.manifest.counts.unmapped}
      />
      <Notice message={notice} onDone={clearNotice} />
    </>
  )
}

/**
 * Place names for the center pin. Starts approximate (nearest barangay center) as soon as the
 * barangay list arrives, then exact once the borders have loaded in the background.
 */
function usePlaceLookup(data: PublicData): PlaceLookup | null {
  const [lookup, setLookup] = useState<PlaceLookup | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const barangays = await data.barangays()
      if (cancelled) return
      setLookup({ places: data.places, barangays, index: null })
      const outlines = await data.barangayOutlines()
      if (cancelled || !outlines) return
      setLookup({ places: data.places, barangays, index: new BarangayIndex(outlines) })
    })().catch(() => {
      // Names are a convenience: without them the pin still marks the spot.
    })
    return () => {
      cancelled = true
    }
  }, [data])
  return lookup
}
