import { useNavigate, useSearch } from '@tanstack/react-router'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { Suspense, use, useCallback, useEffect, useMemo, useState } from 'react'
import { MapProvider, useMap } from 'react-map-gl/maplibre'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Legend } from '../components/Legend'
import { Notice } from '../components/Notice'
import { StatusPanel } from '../components/StatusPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import { TopBar } from '../components/TopBar'
import {
  DataFormatError,
  loadPublicData,
  NOT_SCORED,
  retryPublicData,
  type PublicData,
} from '../data'
import { CenterPin } from '../map/CenterPin'
import { mappedPoints } from '../map/layers'
import { BarangayIndex, describePlace, type PlaceLookup } from '../map/places'
import { currentPosition } from '../map/location'
import { ProjectMap } from '../map/ProjectMap'
import type { TownMatch } from '../map/towns'
import {
  COLUMNS_FROM_ZOOM,
  flightDuration,
  MAP_ID,
  OPENING_TILT,
  searchFromView,
  viewFromSearch,
  type View,
} from '../map/view'
import { markWelcomeDone, shouldShowWelcome } from '../state/welcome'
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import styles from './MapScreen.module.css'
import { SearchBox } from '../search/SearchBox'
import { ProjectCard } from './ProjectCard'
import { offMapPlace, projectPlace, useOpenProject } from './useOpenProject'
import { Welcome } from './Welcome'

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
          {/* Animations honour the system's reduced-motion setting. */}
          <MotionConfig reducedMotion="user">
            <MapProvider>
              <MapContent theme={theme} onToggleTheme={toggle} />
            </MapProvider>
          </MotionConfig>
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
  // Read the shared link once; after that the map owns the view (and the open project) and
  // writes them back. Re-reading would reopen a card the moment it writes its own ID.
  const [initialView] = useState(() => viewFromSearch(search))
  const [initialProject] = useState(search.project)
  const [view, setView] = useState<View | null>(null)
  const [moving, setMoving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [welcome, setWelcome] = useState(() => shouldShowWelcome(initialView !== undefined))
  const [locateSignal, setLocateSignal] = useState(0)
  const lookup = usePlaceLookup(data)
  const { [MAP_ID]: map } = useMap()

  const closeWelcome = useCallback(() => {
    markWelcomeDone()
    setWelcome(false)
  }, [])
  const flyToTown = (index: number) => {
    const [west, south, east, north] = data.places.municipalities[index].bbox
    map?.fitBounds([west, south, east, north], {
      ...OPENING_TILT,
      padding: 60,
      maxZoom: 14,
      duration: flightDuration(),
    })
  }
  const flyToBarangay = (index: number) => {
    const barangay = lookup?.barangays[index]
    if (!barangay) return
    map?.flyTo({
      center: barangay.center,
      zoom: 15,
      pitch: OPENING_TILT.pitch,
      duration: flightDuration(),
    })
  }
  const pickTown = (town: TownMatch) => {
    closeWelcome()
    flyToTown(town.index)
  }
  const locateMe = async () => {
    await currentPosition() // rejects with a message the welcome shows; then search instead
    closeWelcome()
    setLocateSignal((n) => n + 1) // "my location" flies there and keeps following
  }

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

  const { open, returnTo, show, close } = useOpenProject({
    data,
    map,
    mapped,
    linkedProject: initialProject,
    linkHasView: initialView !== undefined,
    lookup,
    onNotice: setNotice,
  })
  const openBand = open ? data.points.band[open.index] : null

  return (
    // While a card is open, the basemap fades so the columns and the card stand out.
    <div className={styles.content} data-focus={open !== null}>
      <ProjectMap
        mapped={mapped}
        theme={theme}
        initialView={initialView}
        onMoveStart={onMoveStart}
        onViewChange={onViewChange}
        onNotice={setNotice}
        locateSignal={locateSignal}
        selected={open?.index ?? null}
        onPickProject={show}
        onPickNothing={close}
      />
      {/* The card names the place while it is open, so the pin steps aside. */}
      {!open && <CenterPin lifted={moving} place={place} />}
      <AnimatePresence custom={returnTo}>
        {open && (
          <ProjectCard
            key={open.index}
            project={open.project}
            band={openBand === NOT_SCORED ? null : openBand}
            bandLabel={
              openBand === NOT_SCORED || openBand === null
                ? 'Not yet scored'
                : data.manifest.lookups.bands[openBand]
            }
            place={projectPlace(data, lookup, open.index, open.project)}
            offMap={offMapPlace(data, lookup, open.index, open.project)}
            mock={data.manifest.kind === 'mock'}
            onOpenRelated={(contractId) =>
              void data.indexOf(contractId).then((index) => {
                if (index !== undefined) show(index, null, 'fly')
              })
            }
            from={open.from}
            onClose={close}
          />
        )}
      </AnimatePresence>
      <TopBar
        mock={data.manifest.kind === 'mock'}
        search={
          <SearchBox
            data={data}
            lookup={lookup}
            onPickTown={(index) => {
              close()
              flyToTown(index)
            }}
            onPickBarangay={(index) => {
              close()
              flyToBarangay(index)
            }}
            onPickProject={(index) => show(index, null, 'fly')}
          />
        }
      >
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </TopBar>
      <Legend
        bands={data.manifest.lookups.bands}
        grouped={zoom < COLUMNS_FROM_ZOOM}
        unmapped={data.manifest.counts.unmapped}
      />
      <Notice message={notice} onDone={clearNotice} />
      <AnimatePresence>
        {welcome && (
          <Welcome
            places={data.places}
            onPickTown={pickTown}
            onLocate={locateMe}
            onSkip={closeWelcome}
          />
        )}
      </AnimatePresence>
    </div>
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
