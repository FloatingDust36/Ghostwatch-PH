import { useNavigate, useSearch } from '@tanstack/react-router'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapProvider, useMap } from 'react-map-gl/maplibre'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Legend } from '../components/Legend'
import { Notice } from '../components/Notice'
import { StatusPanel } from '../components/StatusPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import { TopBar } from '../components/TopBar'
import { DATA_URL, DataFormatError, loadPublicData, retryPublicData, type AreaKind } from '../data'
import { CenterPin } from '../map/CenterPin'
import { LABEL_SIZE, mappedSites } from '../map/layers'
import { declutter, placeLabels } from '../map/placeLabels'
import { BarangayIndex, describePlace } from '../map/places'
import { usePlaceLookup } from '../map/usePlaceLookup'
import { currentPosition } from '../map/location'
import { readMapColors } from '../map/colors'
import { ProjectMap } from '../map/ProjectMap'
import { AreaFocus } from '../map/AreaFocus'
import { focusArea, focusPlaceName, leftFocus, type PlaceFocus } from '../map/focus'
import { bordersInView, useExactBarangayLines, useLevelBorders } from '../map/levelBorders'
import { levelAt } from '../map/levels'
import type { MunicipalityMatch } from '../map/municipalities'
import {
  COLUMNS_FROM_ZOOM,
  flightDuration,
  flyToArea,
  isNationalView,
  MAP_ID,
  mapZoom,
  NATIONAL_ANGLE,
  nationalCenter,
  PLACE_TILT,
  searchFromView,
  viewFromSearch,
  type View,
} from '../map/view'
import { markWelcomeDone, shouldShowWelcome } from '../state/welcome'
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import styles from './MapScreen.module.css'
import { SearchBox } from '../search/SearchBox'
import {
  areaInView,
  areaToFocus,
  comparison,
  mostFlaggedFirst,
  summarize,
} from '../state/areaSummary'
import {
  filtersFromSearch,
  isFiltering,
  matches,
  searchFromFilters,
  type Filters,
} from '../state/filters'
import { documentFindings } from '../api/documents'
import { ghostStep } from '../api/ghost'
import { trackReport } from '../api/reports'
import { act, isAction, type MapActions } from '../ghost/actions'
import type { LoopDeps } from '../ghost/loop'
import { describeFilters, type ToolContext } from '../ghost/tools'
import { DescriptionSearch } from '../search/descriptionSearch'
import { AboutButton, AboutPanel } from './AboutPanel'
import { PlaceCard } from './PlaceCard'
import type { SiteItem } from './CardDetails'
import { FilterChips } from './FilterChips'
import { FilterButton, FilterPanel } from './FilterPanel'
import { GhostButton, GhostPanel } from './GhostPanel'
import { ProjectCard } from './ProjectCard'
import { UnpinnedBadge, UnpinnedList } from './Unpinned'
import {
  offMapPlace,
  pinnedSites,
  FIT_UP_TO,
  centerOf,
  placeShape,
  projectPlace,
  useOpenProject,
} from './useOpenProject'
import { publishedCount } from '../api/feed'
import { ProjectTable, ViewSwitch, type View as ScreenView } from './ProjectTable'
import { ReportsView } from './ReportsView'
import { Welcome } from './Welcome'

/** Where the map's top bar ends, in pixels (tokens.css --bar-bottom: taller on phones). */
const barBottom = () =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-bottom')) || 76

export function MapScreen() {
  const { theme, toggle } = useTheme()
  const [attempt, setAttempt] = useState(0)
  return (
    <main className={styles.screen}>
      <ErrorBoundary
        key={attempt}
        // The exact problem goes to the browser's console (React reports what a boundary caught).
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
                ? 'The map’s files didn’t come through as expected. Try again in a moment.'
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
  // Every site on the map (for opening a project, even if filters hide it), and those the
  // filters keep.
  const allMapped = useMemo(() => mappedSites(data.sites, data.projects), [data])
  const search = useSearch({ from: '/map' })
  const navigate = useNavigate({ from: '/map' })
  // Read the shared link once; after that the map owns the view (and the open project) and
  // writes them back. Re-reading would reopen a card the moment it writes its own ID.
  const [initialView] = useState(() => viewFromSearch(search))
  const [initialProject] = useState(search.project)
  const [view, setView] = useState<View | null>(null)
  const [moving, setMoving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // Not over the table, nor when a link already says where to look.
  const [welcome, setWelcome] = useState(() =>
    shouldShowWelcome(initialView !== undefined || search.view !== undefined),
  )
  const [locateSignal, setLocateSignal] = useState(0)
  const lookup = usePlaceLookup(data)
  const { [MAP_ID]: map } = useMap()
  // Map, Table, or Reports: the same projects and filters, three ways to look at them.
  const screenView: ScreenView = search.view ?? 'map'
  const onMap = screenView === 'map'
  const showView = (view: ScreenView) =>
    void navigate({ search: (prev) => ({ ...prev, view: view === 'map' ? undefined : view }) })
  // The Reports view's search, kept here so a card can open it on its project.
  const [reportQuery, setReportQuery] = useState('')

  const [filters, setFiltersState] = useState(() => filtersFromSearch(search, data.manifest))
  const [filtering, setFiltering] = useState(false) // the panel is open
  const [about, setAbout] = useState(false) // "About this map" is open
  const [ghost, setGhost] = useState(false) // Ghost's panel is open (A18)
  const active = isFiltering(filters)
  const matched = useMemo(
    () => (active ? matches(data.projects, data.sites, filters) : null),
    [active, data, filters],
  )
  const include = useMemo(
    () => (matched ? (i: number) => matched.projects[i] === 1 : undefined),
    [matched],
  )
  const mapped = useMemo(
    () => (matched ? mappedSites(data.sites, data.projects, matched.sites) : allMapped),
    [matched, data, allMapped],
  )
  const matching = matched?.count ?? data.projects.count
  const [unpinnedList, setUnpinnedList] = useState<{
    place: string
    projects: number[]
    kind?: 'unpinned' | 'all'
  } | null>(null)
  const setFilters = (next: Filters) => {
    setFiltersState(next)
    void navigate({
      search: (prev) => ({ ...prev, ...searchFromFilters(next, data.manifest) }),
      replace: true,
    })
  }
  const activeCount =
    filters.groups.length + filters.regions.length + filters.bands.length + filters.redFlags.length

  // The place picked (any level): its border drawn, the rest faded, until the map leaves it.
  const [focus, setFocus] = useState<PlaceFocus | null>(null)
  const mapColors = useMemo(() => readMapColors(theme), [theme])

  const closeWelcome = useCallback(() => {
    markWelcomeDone()
    setWelcome(false)
  }, [])
  /** Fit a place to the screen and focus it once the map lands there. */
  const focusPlace = (kind: AreaKind, index: number) => {
    setFocus(null) // the old focus lets go; the new one starts once the map lands
    void placeShape(data, kind, index).then((shape) => {
      if (map && shape) {
        flyToArea(map, shape.bbox, undefined, FIT_UP_TO[kind], () =>
          setFocus({ kind, index, ...shape, home: centerOf(map) }),
        )
      }
    })
  }
  const pickMunicipality = (municipality: MunicipalityMatch) => {
    closeWelcome()
    focusPlace('municipality', municipality.index)
  }
  const locateMe = async () => {
    await currentPosition() // rejects with a message the welcome shows; then search instead
    closeWelcome()
    setLocateSignal((n) => n + 1) // "my location" finds you and keeps following
  }
  /** Where "my location" lands: your barangay, exactly as if you had searched it (fitted,
   * tilted, outlined); out at sea or without borders, a tilted street-level view of you. */
  const arriveAt = (here: { lng: number; lat: number }) => {
    void (async () => {
      let index = lookup?.index ?? null
      if (!index) {
        const outlines = await data.barangayOutlines().catch(() => null)
        index = outlines ? new BarangayIndex(outlines) : null
      }
      const barangay = index?.find(here.lng, here.lat)
      if (barangay !== undefined) focusPlace('barangay', barangay)
      else if (map) {
        map.flyTo({
          center: [here.lng, here.lat],
          zoom: mapZoom(map, 10),
          ...PLACE_TILT,
          duration: flightDuration(),
        })
      }
    })()
  }

  // A bare address opens the national view, so the link stays bare until the map first leaves it.
  const bareLink = useRef(initialView === undefined)
  const onViewChange = useCallback(
    (next: View) => {
      setView(next)
      setMoving(false)
      setFocus((current) => (current !== null && leftFocus(current, next) ? null : current))
      if (bareLink.current && isNationalView(next)) return
      bareLink.current = false
      void navigate({ search: (prev) => ({ ...prev, ...searchFromView(next) }), replace: true })
    },
    [navigate],
  )
  const onMoveStart = useCallback(() => setMoving(true), [])
  const clearNotice = useCallback(() => setNotice(null), [])

  // While a picked place is in focus, the pin and the summary describe it, whatever the zoom. (A
  // focus set by the pin is the place they describe anyway.)
  const picked = focus && !focus.auto ? focus : null
  const place = useMemo(() => {
    if (picked && lookup) return focusPlaceName(data.places, lookup.barangays, picked)
    return view && lookup ? describePlace(lookup, view.longitude, view.latitude, view.zoom) : null
  }, [view, lookup, picked, data])
  const zoom = view?.zoom ?? initialView?.zoom ?? 0
  const loadedBorders = useLevelBorders(data, view ? levelAt(view.zoom) : null)
  // At the barangay level, the exact lines once every city around has loaded (ADR 0040).
  const exact = useExactBarangayLines(
    data,
    view && levelAt(view.zoom) === 'barangay' ? [view.longitude, view.latitude] : null,
  )
  const borders = useMemo(() => {
    if (!view) return []
    const level = levelAt(view.zoom)
    if (level === 'barangay' && exact.complete) return exact.chunks
    return bordersInView(loadedBorders, level, [view.longitude, view.latitude])
  }, [loadedBorders, view, exact])

  const summary = useMemo(() => {
    if (!view) return null
    const area =
      picked && lookup
        ? focusArea(data.places, lookup.barangays, picked)
        : areaInView(data.places, lookup, view.longitude, view.latitude, view.zoom)
    const counts = summarize(data.projects, data.sites, area, matched)
    return {
      area,
      counts,
      compared: area.kind === 'country' ? null : comparison(counts, mapped.average),
      unpinned: counts.unpinned,
    }
  }, [view, lookup, picked, data, matched, mapped])
  // The names of the places of the level the map is on, all but the one the pin names (ADR 0040).
  const labels = useMemo(() => {
    if (!view) return []
    const area = summary?.area
    const here = area && area.kind !== 'country' ? { kind: area.kind, index: area.index } : null
    const level = levelAt(view.zoom)
    const candidates = placeLabels(
      data.places,
      lookup?.barangays ?? null,
      level,
      [view.longitude, view.latitude],
      here,
    )
    if (!map) return []
    const canvas = map.getMap().getCanvas()
    // How many pixels a small step east spans: at the center, and where each name lands. Their
    // ratio is how much a name drawn there shrinks with the tilt.
    const STEP = 0.01
    const span = (lng: number, lat: number) => {
      const a = map.project([lng, lat])
      const b = map.project([lng + STEP, lat])
      return Math.hypot(b.x - a.x, b.y - a.y)
    }
    const atCenter = span(view.longitude, view.latitude)
    return declutter(
      candidates,
      ([lng, lat]) => {
        const at = map.project([lng, lat])
        if (!Number.isFinite(at.x) || !Number.isFinite(at.y) || atCenter === 0) return null
        return { x: at.x, y: at.y, scale: span(lng, lat) / atCenter }
      },
      LABEL_SIZE[level],
      [canvas.clientWidth, canvas.clientHeight],
      // Clear of the top bar (two rows on phones) and of the map controls down the right.
      [barBottom() + 4, 72, 0, 0],
    )
  }, [view, data, lookup, summary, map])
  // Where the "not pinned" badge stands: the center of the place the summary is about (none for
  // the whole country).
  const badgeCenter = ((): [number, number] | null => {
    const area = summary?.area
    if (area?.kind === 'region') return data.places.regions[area.index].center
    if (area?.kind === 'province') return data.places.provinces[area.index].center
    if (area?.kind === 'municipality') return data.places.municipalities[area.index].center
    if (area?.kind === 'barangay') return lookup?.barangays[area.index]?.center ?? null
    return null
  })()

  const { open, returnTo, show, showSite, close } = useOpenProject({
    data,
    map,
    mapped: allMapped,
    linkedProject: initialProject,
    linkHasView: initialView !== undefined,
    lookup,
    onNotice: setNotice,
    onFocus: setFocus,
  })
  // How many published citizen reports the open project has (shown on its card).
  const [reportCount, setReportCount] = useState<{ id: string; count: number } | null>(null)
  const openId = open?.project?.contract_id
  useEffect(() => {
    if (!openId) return
    let cancelled = false
    publishedCount(openId)
      .then((count) => !cancelled && setReportCount({ id: openId, count }))
      .catch(() => {
        // The count is extra: the card works without it.
      })
    return () => {
      cancelled = true
    }
  }, [openId])
  // With no place picked, the place the pin lands on is put in focus, and the focus follows the
  // pin. Not over the sea, nor while a card is open: then the open project is what is in focus.
  useEffect(() => {
    if (!view || moving || (focus && !focus.auto)) return
    const target = open
      ? null
      : areaToFocus(data.places, lookup, view.longitude, view.latitude, view.zoom)
    if (!target) {
      if (focus) setFocus(null)
      return
    }
    if (focus && focus.kind === target.kind && focus.index === target.index) return
    let stale = false
    void placeShape(data, target.kind, target.index).then((shape) => {
      if (stale || !shape) return
      const next: PlaceFocus = {
        kind: target.kind,
        index: target.index,
        ...shape,
        home: [view.longitude, view.latitude],
        auto: true,
      }
      // A place picked meanwhile keeps its focus.
      setFocus((current) => (current && !current.auto ? current : next))
    })
    return () => {
      stale = true
    }
  }, [view, moving, focus, open, data, lookup])

  const openBand = open ? data.projects.band[open.index] : null
  const openSites = useMemo((): SiteItem[] => {
    if (!open?.project) return []
    const first = data.sites.start[open.index]
    return open.project.sites.map((site, k) => ({
      row: first + k,
      place: projectPlace(data, lookup, open.index, open.project, first + k),
      work: site.type_of_work ?? site.infra_type ?? 'Work',
      onMap: !Number.isNaN(data.sites.lng[first + k]),
    }))
  }, [open, data, lookup])
  const openProject = (index: number) => {
    setUnpinnedList(null)
    show(index, null, 'fly')
  }

  // Ghost's actions (A18): the same handlers as the controls, kept current for its loop.
  const mapActions: MapActions = {
    focus: (area) => {
      close()
      setUnpinnedList(null)
      if (!onMap) showView('map')
      focusPlace(area.kind, area.index)
    },
    wholeCountry: () => {
      close()
      setUnpinnedList(null)
      setFocus(null)
      if (!onMap) showView('map')
      if (!map) return
      const { longitude, latitude } = nationalCenter()
      map.flyTo({
        center: [longitude, latitude],
        zoom: mapZoom(map, 0),
        ...NATIONAL_ANGLE,
        duration: flightDuration(),
      })
    },
    openProject: (index, site) => {
      setUnpinnedList(null)
      show(index, null, 'fly', site)
    },
    setFilters,
    filters: () => filters,
    showView,
    showNotPinned: (place, projects) => setUnpinnedList({ place, projects }),
    locateMe: async () => {
      await currentPosition()
      setLocateSignal((n) => n + 1)
    },
    openReportForm: (id) => void navigate({ to: '/report', search: id ? { project: id } : {} }),
  }
  const mapActionsRef = useRef(mapActions)
  mapActionsRef.current = mapActions

  // What Ghost's loop reads at each step: the map's data, filters, and view as they are then.
  const descriptionSearch = useMemo(
    () => new DescriptionSearch(new URL(DATA_URL, location.href).href),
    [],
  )
  useEffect(() => () => descriptionSearch.dispose(), [descriptionSearch])
  const summaryArea = summary?.area ?? null
  const ghostState = {
    ctx: {
      data,
      filters,
      focus: summaryArea && summaryArea.kind !== 'country' ? summaryArea : null,
      searchDescriptions: (words: string, limit: number) => descriptionSearch.search(words, limit),
      documentFindings,
      publishedCount,
      trackReport: (code: string) => trackReport(code),
    } satisfies ToolContext,
    view: {
      view: screenView,
      zoom,
      level: levelAt(zoom),
      place_in_view: summaryArea ? { name: summaryArea.name, ...placeCode(summaryArea) } : null,
      open_project: openId ?? null,
      filters: describeFilters(data, filters),
    },
  }
  const ghostRef = useRef(ghostState)
  ghostRef.current = ghostState
  const ghostDeps = useMemo<LoopDeps>(
    () => ({
      step: (messages, view) => ghostStep(messages, view),
      view: () => ghostRef.current.view,
      ctx: () => ghostRef.current.ctx,
      map: () => mapActionsRef.current,
    }),
    [],
  )
  /** A place's code for Ghost (PSA's), when the map knows it. */
  function placeCode(area: NonNullable<typeof summaryArea>): { code?: string } {
    switch (area.kind) {
      case 'country':
        return { code: 'PH' }
      case 'region':
        return { code: data.places.regions[area.index].psgc }
      case 'province':
        return { code: data.places.provinces[area.index].psgc }
      case 'municipality':
        return { code: data.places.municipalities[area.index].psgc }
      case 'barangay': {
        const code = lookup?.barangays[area.index]?.psgc
        return code ? { code } : {}
      }
    }
  }
  useEffect(() => {
    // Browser tests drive Ghost's actions directly (dev builds only).
    if (!import.meta.env.DEV) return
    const ghost = (name: string, args: Record<string, unknown>) =>
      isAction(name)
        ? act(name, args, data, mapActionsRef.current)
        : Promise.reject(new Error(`${name} is not an action`))
    // The map adds its own test hooks when it is ready; this one may come first.
    window.__ghostwatch = { ...window.__ghostwatch, ghost } as typeof window.__ghostwatch
  }, [data])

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
        onArrive={arriveAt}
        selected={open?.site ?? null}
        onPickSite={(site, at) => {
          setUnpinnedList(null)
          show(data.sites.project[site], at, 'glide', site)
        }}
        onPickNothing={close}
        focus={focus}
        borders={borders}
        labels={labels}
        labelLevel={view ? levelAt(view.zoom) : 'country'}
      >
        {summary && badgeCenter && summary.unpinned.length > 0 && (
          <UnpinnedBadge
            name={summary.area.name}
            center={badgeCenter}
            count={summary.unpinned.length}
            onOpen={() => {
              close()
              setUnpinnedList({ place: summary.area.name, projects: summary.unpinned })
            }}
          />
        )}
        <AreaFocus focus={focus} colors={mapColors} />
      </ProjectMap>
      {/* The card names the place while it is open, so the pin steps aside. */}
      {!open && onMap && <CenterPin lifted={moving} place={place} />}
      {screenView === 'reports' && (
        <ReportsView
          data={data}
          keep={matched?.projects ?? null}
          query={reportQuery}
          onQuery={setReportQuery}
          onOpen={(index) => show(index, null, 'stay')}
        />
      )}
      {screenView === 'table' && (
        <ProjectTable
          data={data}
          keep={matched?.projects ?? null}
          onOpen={(index) => show(index, null, 'stay')}
        />
      )}
      <AnimatePresence custom={returnTo}>
        {open && (
          <ProjectCard
            key={open.index}
            project={open.project}
            band={openBand}
            bandLabel={openBand === null ? '' : data.manifest.lookups.bands[openBand]}
            place={projectPlace(data, lookup, open.index, open.project, open.site)}
            onMap={pinnedSites(data, open.index).length > 0}
            offMap={offMapPlace(data, lookup, open.index, open.project)}
            publishedReports={reportCount && reportCount.id === openId ? reportCount.count : null}
            onShowReports={() => {
              setReportQuery(open.project?.contract_id ?? '')
              showView('reports')
            }}
            sites={openSites}
            currentSite={open.site}
            onShowSite={showSite}
            from={open.from}
            onClose={close}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {unpinnedList && !open && (
          <UnpinnedList
            data={data}
            place={unpinnedList.place}
            projects={unpinnedList.projects}
            kind={unpinnedList.kind}
            onPick={openProject}
            onClose={() => setUnpinnedList(null)}
          />
        )}
      </AnimatePresence>
      <TopBar
        end={<ThemeToggle theme={theme} onToggle={onToggleTheme} />}
        search={
          <SearchBox
            data={data}
            lookup={lookup}
            onPickPlace={(kind, index) => {
              close()
              focusPlace(kind, index)
            }}
            onPickProject={openProject}
            include={include}
          />
        }
      >
        <ViewSwitch view={screenView} onChange={showView} />
        <FilterButton
          active={activeCount}
          open={filtering}
          onClick={() => {
            setAbout(false)
            setGhost(false)
            setFiltering((f) => !f)
          }}
        />
        <AboutButton
          open={about}
          onClick={() => {
            setFiltering(false)
            setGhost(false)
            setAbout((a) => !a)
          }}
        />
      </TopBar>
      <FilterChips
        manifest={data.manifest}
        places={data.places}
        filters={filters}
        onChange={setFilters}
      />
      <AnimatePresence>
        {filtering && (
          <FilterPanel
            manifest={data.manifest}
            places={data.places}
            filters={filters}
            matching={matching}
            onChange={setFilters}
            onClose={() => setFiltering(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {about && <AboutPanel manifest={data.manifest} onClose={() => setAbout(false)} />}
      </AnimatePresence>
      {summary && !open && onMap && (
        <PlaceCard
          name={summary.area.name}
          parent={summary.area.kind === 'country' ? null : (place?.secondary ?? null)}
          summary={summary.counts}
          compared={summary.compared}
          filtering={active}
          onShowUnpinned={() =>
            setUnpinnedList({ place: summary.area.name, projects: summary.unpinned })
          }
          onReport={() =>
            void navigate({
              to: '/report',
              // The whole country: the form starts on the whole country too. A place: there,
              // with the place outlined.
              search:
                view && summary.area.kind !== 'country'
                  ? {
                      lat: view.latitude,
                      lng: view.longitude,
                      place: placeCode(summary.area).code,
                    }
                  : {},
            })
          }
          onSeeProjects={() =>
            setUnpinnedList({
              place: summary.area.name,
              projects: mostFlaggedFirst(summary.counts.all, data.projects),
              kind: 'all',
            })
          }
        />
      )}
      <div className={styles.corner}>
        <GhostButton
          open={ghost}
          onClick={() => {
            setFiltering(false)
            setAbout(false)
            setGhost((g) => !g)
          }}
        />
        {onMap && (
          <Legend
            bands={data.manifest.lookups.bands}
            grouped={zoom < COLUMNS_FROM_ZOOM}
            unmapped={data.manifest.counts.unmapped}
            showing={
              active ? { shown: mapped.projectCount, total: allMapped.projectCount } : undefined
            }
            onHowToRead={() => setAbout(true)}
          />
        )}
      </div>
      <AnimatePresence>
        {ghost && <GhostPanel deps={ghostDeps} onClose={() => setGhost(false)} />}
      </AnimatePresence>
      <Notice message={notice} onDone={clearNotice} />
      <AnimatePresence>
        {welcome && (
          <Welcome
            places={data.places}
            onPickMunicipality={pickMunicipality}
            onLocate={locateMe}
            onSkip={closeWelcome}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
