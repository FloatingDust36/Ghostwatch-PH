import { ButtonIcon } from '../components/ButtonIcon'
import { Notice } from '../components/Notice'
import { Link, useSearch } from '@tanstack/react-router'
import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { MapProvider, useMap } from 'react-map-gl/maplibre'
import { ReportError, sendReport, type Sent as SentReport } from '../api/reports'
import { Backdrop } from '../components/Backdrop'
import { Kicker } from '../components/Kicker'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { loadPublicData, type PublicData } from '../data'
import { AreaFocus } from '../map/AreaFocus'
import { CenterPin } from '../map/CenterPin'
import { readMapColors } from '../map/colors'
import { leftFocus } from '../map/focus'
import { mappedSites } from '../map/layers'
import { levelAt } from '../map/levels'
import { currentPosition } from '../map/location'
import { STREET_STYLES } from '../map/maplibre'
import { areaByCode } from '../map/placeCodes'
import { ProjectMap } from '../map/ProjectMap'
import { usePlaceLookup } from '../map/usePlaceLookup'
import { flightDuration, MAP_ID, mapZoom, PLACE_TILT, type View } from '../map/view'
import { SearchBox } from '../search/SearchBox'
import { rememberReport } from '../state/myReports'
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import tone from '../styles/tone.module.css'
import styles from './ReportScreen.module.css'
import { PhotoPicker } from './PhotoPicker'
import { useMapPlaces } from './useMapPlaces'
import { Busy } from '../components/Busy'
import { MapLoading } from './MapLoading'

const MIN_TEXT = 20
const MAX_TEXT = 4000

/**
 * Send a report, anonymously: what you saw, where, and optionally which project and photos.
 * Spec: docs/specs/A12-B8-reports.md (1, 2).
 */
export function ReportScreen() {
  const { theme, toggle } = useTheme()
  return (
    <div className={page.page}>
      <Backdrop />
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/track" className={page.secondary}>
          <ButtonIcon name="track" />
          Track a Report
        </Link>
      </PageBar>
      <main className={styles.main}>
        <Kicker fil="Mag-ulat" eng="Report" />
        <h1 className={styles.title}>Report a Project</h1>
        <p className={styles.lead}>
          Tell us what you see at a public works project. You don’t need an account, nothing you
          send shows who you are, and a reviewer checks every report before it is published.
        </p>
        <Suspense fallback={<MapLoading />}>
          <MapProvider>
            <FreshForm theme={theme} />
          </MapProvider>
        </Suspense>
      </main>
    </div>
  )
}

/** The project a report is about, when one is chosen. */
interface Chosen {
  index: number
  id: string
  description: string
}

/** Where the form's map starts: a place card's spot, or the whole country. (A project's card
 * starts on its site once the project has loaded.) */
function startView(near: { lat: number; lng: number } | null): View | undefined {
  return near ? { longitude: near.lng, latitude: near.lat, zoom: 9, ...PLACE_TILT } : undefined
}

/** A project's first site on the map (a site row), or null if none is pinned. */
function firstPinnedSite(data: PublicData, index: number): number | null {
  for (let row = data.sites.start[index]; row < data.sites.start[index + 1]; row++) {
    if (!Number.isNaN(data.sites.lng[row])) return row
  }
  return null
}

/** Opened from a project's card: that project, and the view of its site (none if unpinned). */
interface LinkedStart {
  chosen: Chosen
  view: View | undefined
}
const linkedStarts = new Map<string, Promise<LinkedStart | null>>()
function linkedStart(data: PublicData, contractId: string): Promise<LinkedStart | null> {
  const id = contractId.toUpperCase()
  if (!linkedStarts.has(id)) {
    linkedStarts.set(
      id,
      (async () => {
        const index = await data.indexOf(id)
        if (index === undefined) return null
        const project = await data.project(index)
        const row = firstPinnedSite(data, index)
        return {
          chosen: { index, id: project.contract_id, description: project.description },
          view:
            row === null
              ? undefined
              : {
                  longitude: data.sites.lng[row],
                  latitude: data.sites.lat[row],
                  zoom: 10,
                  ...PLACE_TILT,
                },
        }
      })().catch(() => null),
    )
  }
  return linkedStarts.get(id)!
}

/** The form, started over whenever its address changes (a project or a place in the link), so
 * it never keeps what an earlier address chose. */
function FreshForm({ theme }: { theme: Theme }) {
  const { project, lat, lng, place } = useSearch({ from: '/report' })
  return <ReportForm key={[project, lat, lng, place].join('|')} theme={theme} />
}

function ReportForm({ theme }: { theme: Theme }) {
  const {
    project: contractId,
    lat: nearLat,
    lng: nearLng,
    place: placeCode,
  } = useSearch({ from: '/report' })
  const data = use(loadPublicData())
  // Read before the map draws, so the map starts on the project's site.
  const linked = contractId ? use(linkedStart(data, contractId)) : null
  const lookup = usePlaceLookup(data)
  const mapped = useMemo(() => mappedSites(data.sites, data.projects), [data])
  const { [MAP_ID]: map } = useMap()
  const mapColors = useMemo(() => readMapColors(theme), [theme])
  const ids = useId()

  // Opened from a place card: start where the map was, in the place the card was about.
  const near =
    !contractId && nearLat !== undefined && nearLng !== undefined
      ? { lat: nearLat, lng: nearLng }
      : null
  const [initialView] = useState(() => linked?.view ?? startView(near))
  const [view, setView] = useState<View | null>(null)
  const [moving, setMoving] = useState(false)
  // The pin has been put somewhere on purpose (a project's site counts).
  const [pinned, setPinned] = useState(() => Boolean(linked?.view))
  const [chosen, setChosen] = useState<Chosen | null>(() => linked?.chosen ?? null)
  const places = useMapPlaces({
    data,
    lookup,
    map,
    view,
    moving,
    edges: () => [8, 64, 0, 0], // clear of the map controls down the right
  })
  const [locating, setLocating] = useState(false)
  const [locateSignal, setLocateSignal] = useState(0)
  const [body, setBody] = useState('')
  const [photos, setPhotos] = useState<File[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<SentReport | null>(null)

  /** The project the report is about: shown on the form, its column highlighted, and the pin
   * taken to its site (one of them, for a project with several). */
  const choose = async (index: number, how: 'fly' | 'stay') => {
    const project = await data.project(index)
    setChosen({ index, id: project.contract_id, description: project.description })
    const row = firstPinnedSite(data, index)
    if (row === null || !map || how === 'stay') return
    const center: [number, number] = [data.sites.lng[row], data.sites.lat[row]]
    map.flyTo({ center, zoom: mapZoom(map, 10), ...PLACE_TILT, duration: flightDuration() })
    setPinned(true)
  }
  // Opened from a place card: that place fitted and outlined, as a search for it would.
  const placed = useRef(false)
  useEffect(() => {
    if (!placeCode || !map || placed.current) return
    placed.current = true
    void areaByCode(data, placeCode).then((area) => {
      if (area && area.kind !== 'country') {
        places.focusPlace(area.kind, area.index)
        setPinned(true)
      }
    })
    // places.focusPlace reads the current map; running once, when the map is there, is the point.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [placeCode, map, data])

  const { setFocus } = places
  const onViewChange = useCallback(
    (next: View) => {
      setView(next)
      setMoving(false)
      setFocus((current) => (current !== null && leftFocus(current, next) ? null : current))
    },
    [setFocus],
  )
  const onMoveStart = useCallback(() => setMoving(true), [])

  const place = pinned ? places.place : null
  const placeName = place ? [place.primary, place.secondary].filter(Boolean).join(', ') : null
  const text = body.trim()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // Opened from a project, its site is the spot even before the map has said where it is.
    const spot = view ?? linked?.view
    if (!pinned || !spot) {
      return setProblem('Move the map so the pin is on the spot, or search for a place.')
    }
    if (text.length < MIN_TEXT)
      return setProblem(`Describe what you saw in at least ${MIN_TEXT} characters.`)
    setProblem(null)
    setSending(true)
    try {
      const result = await sendReport({
        body: text,
        latitude: spot.latitude,
        longitude: spot.longitude,
        placeName,
        contractId: chosen?.id ?? null,
        photos,
      })
      rememberReport(result.code)
      setSent(result)
    } catch (error) {
      setProblem(error instanceof ReportError ? error.message : 'The report couldn’t be sent.')
    } finally {
      setSending(false)
    }
  }

  if (sent) return <Sent code={sent.code} match={sent.match} named={chosen !== null} />

  const chosenSite = chosen ? firstPinnedSite(data, chosen.index) : null
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <section className={styles.where} data-tone="info" aria-labelledby={`${ids}-where`}>
        <h2 id={`${ids}-where`}>
          <span className={tone.mark} aria-hidden>
            <ButtonIcon name="pin" />
          </span>
          Where is it?
        </h2>
        <div className={styles.find}>
          <div className={styles.search}>
            <SearchBox
              data={data}
              lookup={lookup}
              onPickPlace={(kind, index) => {
                places.focusPlace(kind, index)
                setPinned(true)
              }}
              onPickProject={(index) => void choose(index, 'fly')}
            />
          </div>
          <button
            type="button"
            className={`${tone.button} ${tone.big}`}
            data-tone="info"
            disabled={locating}
            onClick={async () => {
              setLocating(true)
              try {
                await currentPosition() // rejects with a message to show
                setLocateSignal((n) => n + 1) // the map's own "my location" takes you there
                setPinned(true)
              } catch (error) {
                setProblem(
                  error instanceof Error ? error.message : 'Your location couldn’t be found.',
                )
              } finally {
                setLocating(false)
              }
            }}
          >
            {locating ? (
              <Busy>Finding you…</Busy>
            ) : (
              <>
                <ButtonIcon name="pin" />
                Use My Location
              </>
            )}
          </button>
        </div>
        <div className={styles.map}>
          <ProjectMap
            mapped={mapped}
            theme={theme}
            initialView={initialView}
            onMoveStart={onMoveStart}
            onViewChange={onViewChange}
            onNotice={setProblem}
            locateSignal={locateSignal}
            selected={chosenSite}
            onPickSite={(site) => {
              void choose(data.sites.project[site], 'stay')
              // The pin goes to the column tapped: that is where the project is.
              map?.easeTo({ center: [data.sites.lng[site], data.sites.lat[site]] })
              setPinned(true)
            }}
            onPickNothing={() => {}}
            focus={places.focus}
            borders={places.borders}
            labels={places.labels}
            labelLevel={view ? levelAt(view.zoom) : 'country'}
            styles={STREET_STYLES}
            onDrag={() => setPinned(true)}
            compact
          >
            <AreaFocus focus={places.focus} colors={mapColors} />
          </ProjectMap>
          <CenterPin lifted={moving} place={place} />
          <p className={styles.tip} aria-live="polite">
            {pinned && place?.onLand
              ? `In ${place.primary}. Move the map until the pin is on the spot.`
              : pinned
                ? 'Move the map until the pin is on the spot.'
                : 'Search a place or use your location, then move the map until the pin is on the spot.'}
          </p>
        </div>
        <div className={styles.field}>
          <span className={styles.fieldLabel} id={`${ids}-project`}>
            Project <span className={styles.optional}>(optional)</span>
          </span>
          {chosen ? (
            <div
              className={styles.chosen}
              data-testid="report-project"
              aria-labelledby={`${ids}-project`}
            >
              <strong>{chosen.id}</strong>
              <span title={chosen.description}>{chosen.description}</span>
              <button
                type="button"
                className={styles.clear}
                aria-label="Not this project"
                onClick={() => setChosen(null)}
              >
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
          ) : (
            <p className={styles.unchosen}>
              Tap its column on the map, or search for it. Not sure? Leave it empty.
            </p>
          )}
        </div>
      </section>

      <section className={styles.what} data-tone="wait" aria-labelledby={`${ids}-what`}>
        <h2 id={`${ids}-what`}>
          <span className={tone.mark} aria-hidden>
            <ButtonIcon name="reports" />
          </span>
          What did you see?
        </h2>
        <label className={styles.label} htmlFor={`${ids}-body`}>
          Describe it in your own words
        </label>
        <textarea
          id={`${ids}-body`}
          className={styles.textarea}
          rows={5}
          maxLength={MAX_TEXT}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="What is there, or not there? Since when? Anything that would help someone check."
        />
        <p className={styles.count} aria-live="polite">
          {text.length < MIN_TEXT
            ? `At least ${MIN_TEXT - text.length} more characters`
            : `${text.length.toLocaleString('en-PH')} of ${MAX_TEXT.toLocaleString('en-PH')}`}
        </p>

        <PhotoPicker photos={photos} onChange={setPhotos} onProblem={setProblem} />

        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        <button type="submit" className={page.primary} disabled={sending}>
          {sending ? (
            <Busy>Sending…</Busy>
          ) : (
            <>
              <ButtonIcon name="send" />
              Send Report
            </>
          )}
        </button>
      </section>
    </form>
  )
}

/** The report went through: its code, shown once; the project it is about, as the reporter named
 * it or as the rules suggest (ADR 0027); and what happens next. */
function Sent({ code, match, named }: SentReport & { named: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className={styles.sent} aria-labelledby="sent-title">
      <h2 id="sent-title">Your report was sent</h2>
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Tracking code</span>
        <p className={styles.code} data-testid="tracking-code">
          {code}
        </p>
        <p className={styles.hint}>
          Save it: it’s the only way to follow your report. This browser also keeps it under “My
          reports” on the track page.
        </p>
      </div>
      <div className={styles.find}>
        <button
          type="button"
          className={page.secondary}
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => setCopied(true))
          }}
        >
          Copy the Code
        </button>
        <Notice message={copied ? 'Code copied.' : null} onDone={() => setCopied(false)} />
        <Link to="/track" search={{ code }} className={page.primary}>
          <ButtonIcon name="track" />
          Track It
        </Link>
      </div>
      <div className={styles.field} data-testid="report-match">
        <span className={styles.fieldLabel}>
          Project {match && !named && <span className={styles.optional}>(suggested)</span>}
        </span>
        {match ? (
          <>
            <p className={styles.chosen}>
              <strong>{match.contract_id}</strong>
              <span title={match.description}>{match.description}</span>
            </p>
            {!named && (
              <p className={styles.hint}>
                The nearest project that fits what you wrote. A reviewer confirms it.
              </p>
            )}
          </>
        ) : (
          <p className={styles.unchosen}>A reviewer will find the project it’s about.</p>
        )}
      </div>
      <div className={styles.field}>
        <span className={styles.fieldLabel}>What Happens Next</span>
        <p className={styles.hint}>
          A reviewer reads it and removes anything that could identify someone. Once published, it
          shows on the project’s card and under Reports, for everyone to see.
        </p>
      </div>
    </section>
  )
}
