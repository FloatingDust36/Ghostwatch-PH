import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapProvider, useMap } from 'react-map-gl/maplibre'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Notice } from '../components/Notice'
import { StatusPanel } from '../components/StatusPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import { TopBar } from '../components/TopBar'
import { DATA_URL, DataFormatError, loadPublicData, retryPublicData } from '../data'
import { CenterPin } from '../map/CenterPin'
import { mappedSites, type ReportMark } from '../map/layers'
import { BarangayIndex } from '../map/places'
import { usePlaceLookup } from '../map/usePlaceLookup'
import { currentPosition } from '../map/location'
import { readMapColors } from '../map/colors'
import { ProjectMap } from '../map/ProjectMap'
import { AreaFocus } from '../map/AreaFocus'
import { leftFocus } from '../map/focus'
import { levelAt } from '../map/levels'
import {
  flightDuration,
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
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import styles from './MapScreen.module.css'
import { SearchBox } from '../search/SearchBox'
import { useMapPlaces } from './useMapPlaces'
import { mostFlaggedFirst, summarize } from '../state/areaSummary'
import {
  filtersFromSearch,
  isFiltering,
  matches,
  searchFromFilters,
  type Filters,
} from '../state/filters'
import { publishedComments, type Comment } from '../api/comments'
import { processingReports, type ProcessingReport } from '../api/processing'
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
import { useGhostTalk } from '../ghost/talk'
import { ProjectCard } from './ProjectCard'
import { ProjectReports } from './ProjectReports'
import { UnpinnedBadge, UnpinnedList } from './Unpinned'
import { projectPlace, useOpenProject } from './useOpenProject'
import { publishedCount, reportCounts } from '../api/feed'
import { usePublishedVersion } from '../api/live'
import { ProjectTable, ViewSwitch, type View as ScreenView } from './ProjectTable'
import { feedMemory } from './feedMemory'
import { ReportsView } from './ReportsView'
import { MapLoading } from './MapLoading'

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
              label: 'Try Again',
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
        <Suspense fallback={<MapLoading />}>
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
  const [locateSignal, setLocateSignal] = useState(0)
  const lookup = usePlaceLookup(data)
  const { [MAP_ID]: map } = useMap()
  // Map, Table, or Reports: the same projects and filters, three ways to look at them.
  const screenView: ScreenView = search.view ?? 'map'
  const onMap = screenView === 'map'
  const showView = (view: ScreenView) =>
    void navigate({ search: (prev) => ({ ...prev, view: view === 'map' ? undefined : view }) })
  // The drawer of the open project's reports. Closing it goes back over the step that opened it
  // (so Back and ✕ agree); opened from a link, it just leaves the address.
  const router = useRouter()
  const closeReports = useCallback(() => {
    if (router.history.location.state.drawer) router.history.back()
    else void navigate({ search: (prev) => ({ ...prev, reports: undefined }), replace: true })
  }, [router, navigate])
  // The Reports view's search, kept here so a report's mark on the map can open it on its project.
  const [reportQuery, setReportQuery] = useState('')

  // Where the visitor was in the Reports feed, so coming back from the map lands there.
  const [feedPlace] = useState(feedMemory)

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
  // The projects with published citizen reports (by index) and how many each has, marked on the
  // map, fetched again whenever a report is published or taken down. Extra: the map works
  // without them.
  const published = usePublishedVersion()
  const [reported, setReported] = useState<Map<number, number> | null>(null)
  useEffect(() => {
    let cancelled = false
    reportCounts()
      .then(async (counts) => {
        const byIndex = new Map<number, number>()
        for (const [id, count] of counts) {
          const index = await data.indexOf(id)
          if (index !== undefined) byIndex.set(index, count)
        }
        if (!cancelled) setReported(byIndex)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [data, published])
  const reportMarks = useMemo((): ReportMark[] => {
    if (!reported || reported.size === 0) return []
    const marks: ReportMark[] = []
    for (const row of mapped.index) {
      const count = reported.get(data.sites.project[row])
      if (count) marks.push({ row, count })
    }
    return marks
  }, [reported, mapped, data])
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

  const mapColors = useMemo(() => readMapColors(theme), [theme])
  // A project's card being open pauses the pin's focus (the project is in focus then).
  const [cardOpen, setCardOpen] = useState(false)
  // What Ghost says on the map, and the question a line pointed to (A21).
  const talk = useGhostTalk({ panelOpen: ghost, cardOpen, filtering: activeCount > 0 })
  const [ghostQuestion, setGhostQuestion] = useState<string>()
  const { focus, setFocus, focusPlace, place, area, borders, labels } = useMapPlaces({
    data,
    lookup,
    map,
    view,
    moving,
    paused: cardOpen,
    // Clear of the top bar (two rows on phones) and of the map controls down the right.
    edges: () => [barBottom() + 4, 72, 0, 0],
  })

  /** Where "my location" lands: on you, the pin on your spot, with your barangay outlined and
   * zoomed to fit as a search for it would; out at sea or without borders, a tilted street-level
   * view of you. */
  const arriveAt = (here: { lng: number; lat: number }) => {
    void (async () => {
      let index = lookup?.index ?? null
      if (!index) {
        const outlines = await data.barangayOutlines().catch(() => null)
        index = outlines ? new BarangayIndex(outlines) : null
      }
      const barangay = index?.find(here.lng, here.lat)
      if (barangay !== undefined) focusPlace('barangay', barangay, [here.lng, here.lat])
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
    [navigate, setFocus],
  )
  const onMoveStart = useCallback(() => setMoving(true), [])
  const clearNotice = useCallback(() => setNotice(null), [])

  const zoom = view?.zoom ?? initialView?.zoom ?? 0

  const summary = useMemo(() => {
    if (!view || !area) return null
    const counts = summarize(data.projects, data.sites, area, matched)
    return {
      area,
      counts,
      unpinned: counts.unpinned,
    }
  }, [view, area, data, matched])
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

  const { open, returnTo, show, showSite, close, dismiss } = useOpenProject({
    data,
    map,
    mapped: allMapped,
    linkedProject: initialProject,
    projectInUrl: search.project,
    linkHasView: initialView !== undefined,
    lookup,
    onNotice: setNotice,
    onFocus: setFocus,
  })
  // The Reports tab shows the feed by itself: an open card (and its drawer) goes. One step, so
  // Back brings both back.
  const pickView = (view: ScreenView) => {
    if (view !== 'reports') return showView(view)
    dismiss()
    void navigate({
      search: (prev) => ({ ...prev, view, project: undefined, reports: undefined }),
    })
  }
  useEffect(() => setCardOpen(open !== null), [open])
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
  }, [openId, published])
  // What the AI found in the open project, with the comments on it (shown on its card).
  const [aiFound, setAiFound] = useState<{
    report: ProcessingReport
    comments: Comment[]
  } | null>(null)
  useEffect(() => {
    if (!openId) return
    let cancelled = false
    processingReports(openId)
      .then(async ([report]) => {
        if (!report) return
        // Comments are extra: the findings show without them.
        const comments = await publishedComments([`project:${report.contract_id}`]).catch(() => [])
        if (!cancelled) setAiFound({ report, comments })
      })
      .catch(() => {
        // The card shows its record without them.
      })
    return () => {
      cancelled = true
    }
  }, [openId, published])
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
  // A project chosen by name opens its card. From the Reports tab it opens on the map instead
  // (ADR 0074), as one step, so Back returns to the feed.
  const openProject = (index: number, site: number | null = null) => {
    setUnpinnedList(null)
    const leaving = screenView === 'reports'
    if (leaving) showView('map')
    show(index, null, 'fly', site, leaving)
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
    openProject,
    setFilters,
    filters: () => filters,
    showView: pickView,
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
      processingReports,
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
        reportMarks={reportMarks}
        onPickReports={(project) => {
          void data.ids().then((ids) => {
            setReportQuery(ids[project])
            pickView('reports')
          })
        }}
      >
        {/* Depth over the basemap, under the map's controls (ADR 0045). */}
        <div className={styles.atmosphere} aria-hidden />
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
          onOpen={openProject}
          memory={feedPlace}
          mine={search.mine}
        />
      )}
      {screenView === 'table' && (
        <ProjectTable
          data={data}
          keep={matched?.projects ?? null}
          onOpen={(index) => show(index, null, 'stay')}
          open={open?.index ?? null}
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
            reports={reportCount && reportCount.id === openId ? reportCount.count : null}
            aiFindings={aiFound && aiFound.report.contract_id === openId ? aiFound : null}
            onShowReports={() =>
              void navigate({
                search: (prev) => ({ ...prev, reports: true }),
                state: { drawer: true },
              })
            }
            sites={openSites}
            currentSite={open.site}
            onShowSite={showSite}
            from={open.from}
            onClose={close}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {search.reports && openId && (
          <ProjectReports
            key={openId}
            data={data}
            contractId={openId}
            onClose={closeReports}
            mine={search.mine}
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
        <ViewSwitch view={screenView} onChange={pickView} />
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
          line={talk.line}
          onPutAway={talk.putAway}
          onHold={talk.holding}
          onSpeak={(line) => {
            setFiltering(false)
            setAbout(false)
            setGhostQuestion(line.question)
            setGhost(true)
          }}
          onClick={() => {
            setFiltering(false)
            setAbout(false)
            setGhostQuestion(undefined)
            setGhost((g) => !g)
          }}
        />
      </div>
      <AnimatePresence>
        {ghost && (
          <GhostPanel
            deps={ghostDeps}
            firstQuestion={ghostQuestion}
            onClose={() => setGhost(false)}
          />
        )}
      </AnimatePresence>
      <Notice message={notice} onDone={clearNotice} />
    </div>
  )
}
