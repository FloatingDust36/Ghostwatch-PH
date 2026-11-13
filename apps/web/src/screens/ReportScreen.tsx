import { Link, useSearch } from '@tanstack/react-router'
import { Suspense, use, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import Map, { Layer, Source, type MapRef } from 'react-map-gl/maplibre'
import {
  KIND_LABELS,
  ReportError,
  sendReport,
  type ReportKind,
  type Sent as SentReport,
} from '../api/reports'
import page from '../components/Page.module.css'
import { PageBar } from '../components/PageBar'
import { StatusPanel } from '../components/StatusPanel'
import { loadPublicData, type Outline, type PublicData } from '../data'
import { CenterPin } from '../map/CenterPin'
import { currentPosition } from '../map/location'
import { readMapColors, type RGBA } from '../map/colors'
import { focusFeatures } from '../map/focusShape'
import { maplibre, STREET_STYLES } from '../map/maplibre'
import { searchMunicipalities } from '../map/municipalities'
import { areaByCode } from '../map/placeCodes'
import { describePlace } from '../map/places'
import { usePlaceLookup } from '../map/usePlaceLookup'
import { nationalCenter } from '../map/view'
import { rememberReport } from '../state/myReports'
import type { Theme } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import styles from './ReportScreen.module.css'

const MAX_PHOTOS = 3
const MIN_TEXT = 20
const MAX_TEXT = 4000

/**
 * Send a report, anonymously: what you saw, where, and optionally which project, what kind of
 * problem, and up to 3 photos. Spec: docs/specs/A12-B8-reports.md (1, 2).
 */
export function ReportScreen() {
  const { theme, toggle } = useTheme()
  return (
    <div className={page.page}>
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/track" className={page.secondary}>
          Track a report
        </Link>
      </PageBar>
      <main className={styles.main}>
        <h1 className={styles.title}>Report a project</h1>
        <p className={styles.lead}>
          Tell us what you see at a public works project. You don’t need an account, and nothing you
          send shows who you are.
        </p>
        <Suspense fallback={<StatusPanel title="Loading the map…" busy />}>
          <ReportForm theme={theme} />
        </Suspense>
      </main>
    </div>
  )
}

interface Point {
  lng: number
  lat: number
}

/** The project the report is about, when the form was opened from its card. */
function useLinkedProject(data: PublicData, contractId: string | undefined) {
  const [linked, setLinked] = useState<{ id: string; description: string; at: Point | null }>()
  useEffect(() => {
    if (!contractId) return
    let cancelled = false
    void (async () => {
      const index = await data.indexOf(contractId.toUpperCase())
      if (index === undefined || cancelled) return
      const project = await data.project(index)
      const site = project.sites.find((s) => s.latitude !== null && s.longitude !== null)
      if (cancelled) return
      setLinked({
        id: project.contract_id,
        description: project.description,
        at: site ? { lng: site.longitude!, lat: site.latitude! } : null,
      })
    })()
    return () => {
      cancelled = true
    }
  }, [data, contractId])
  return linked
}

/** The place a report from the place card is about: its name and border (none for the country). */
function useArea(data: PublicData, code: string | undefined) {
  const [area, setArea] = useState<{ name: string; outline: Outline } | null>(null)
  useEffect(() => {
    if (!code) return
    let live = true
    void (async () => {
      const found = await areaByCode(data, code)
      if (!found || found.kind === 'country') return
      const outline = await data.outline(found.kind, found.index)
      if (live && outline) setArea({ name: found.name, outline })
    })().catch(() => {
      // The outline is a guide: without it the map still starts on the spot.
    })
    return () => {
      live = false
    }
  }, [data, code])
  return area
}

const css = ([r, g, b, a]: RGBA) => `rgba(${r},${g},${b},${a / 255})`

/** The place's border, and the veil outside it, as the map draws a place in focus. */
function PlaceOutline({ outline, theme }: { outline: Outline; theme: Theme }) {
  const features = useMemo(() => focusFeatures(outline), [outline])
  const colors = useMemo(() => readMapColors(theme), [theme])
  return (
    <Source id="report-place" type="geojson" data={features}>
      <Layer
        id="report-place-veil"
        type="fill"
        filter={['==', ['get', 'part'], 'veil']}
        paint={{ 'fill-color': colors.focusVeil, 'fill-opacity': colors.focusVeilOpacity }}
      />
      <Layer
        id="report-place-border"
        type="line"
        filter={['==', ['get', 'part'], 'border']}
        paint={{ 'line-color': css(colors.focusBorder), 'line-width': 2.5 }}
      />
    </Source>
  )
}

function ReportForm({ theme }: { theme: Theme }) {
  const {
    project: contractId,
    lat: nearLat,
    lng: nearLng,
    place: placeCode,
  } = useSearch({ from: '/report' })
  const data = use(loadPublicData())
  const lookup = usePlaceLookup(data)
  const linked = useLinkedProject(data, contractId)
  const map = useRef<MapRef>(null)
  const ids = useId()

  // Opened from the place card: start where the map was, in the place the card was about,
  // outlined and named on the pin; moving the map puts the pin on the exact spot.
  const near = !contractId && nearLat !== undefined && nearLng !== undefined
  const area = useArea(data, near ? placeCode : undefined)
  const [point, setPoint] = useState<Point>(() => {
    if (near) return { lng: nearLng, lat: nearLat }
    const { longitude, latitude } = nationalCenter()
    return { lng: longitude, lat: latitude }
  })
  const [pinned, setPlaced] = useState(false) // the pin has been put somewhere on purpose
  const [moving, setMoving] = useState(false)
  const [query, setQuery] = useState('')
  const [locating, setLocating] = useState(false)
  const [body, setBody] = useState('')
  const [kind, setKind] = useState<ReportKind | ''>('')
  const [photos, setPhotos] = useState<File[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<SentReport | null>(null)

  // Opened from a project's card: start at its site (the move then sets the point).
  useEffect(() => {
    if (linked?.at) map.current?.jumpTo({ center: [linked.at.lng, linked.at.lat], zoom: 15 })
  }, [linked])
  const placed = pinned || Boolean(linked?.at) || Boolean(area)

  // The place, all of it in view where it fits, around the spot the map was on.
  useEffect(() => {
    const target = map.current
    // Only when the place arrives, and not once the reporter has moved the map themselves.
    if (!area || !target || pinned || nearLat === undefined || nearLng === undefined) return
    // A box around the spot reaching every side of the place, so all of it fits around the pin.
    const [west, south, east, north] = area.outline.bbox
    const across = Math.max(nearLng - west, east - nearLng)
    const up = Math.max(nearLat - south, north - nearLat)
    const fit = target.cameraForBounds(
      [nearLng - across, nearLat - up, nearLng + across, nearLat + up],
      { padding: { top: 24, right: 24, bottom: 56, left: 24 } }, // clear of the credit line
    )
    if (fit?.zoom !== undefined) {
      target.jumpTo({ center: [nearLng, nearLat], zoom: Math.min(Math.max(fit.zoom, 9), 16) })
    }
  }, [area, nearLat, nearLng, pinned])

  const goTo = (at: Point, zoom: number) => {
    map.current?.flyTo({ center: [at.lng, at.lat], zoom, duration: 1200 })
    setPlaced(true)
  }
  const place = lookup && placed ? describePlace(lookup, point.lng, point.lat, 10) : null
  const placeName = place ? [place.primary, place.secondary].filter(Boolean).join(', ') : null
  const matches = query.trim() ? searchMunicipalities(data.places, query, 5) : []
  const text = body.trim()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!placed) return setProblem('Move the map so the pin is on the spot, or search for a place.')
    if (text.length < MIN_TEXT)
      return setProblem(`Describe what you saw in at least ${MIN_TEXT} characters.`)
    setProblem(null)
    setSending(true)
    try {
      const result = await sendReport({
        body: text,
        latitude: point.lat,
        longitude: point.lng,
        placeName,
        contractId: linked?.id ?? null,
        kind: kind || null,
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

  if (sent) return <Sent code={sent.code} match={sent.match} />

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <section className={styles.where} aria-labelledby={`${ids}-where`}>
        <h2 id={`${ids}-where`}>Where is it?</h2>
        {linked && (
          <p className={styles.project} data-testid="report-project">
            About project <strong>{linked.id}</strong>: {linked.description}
          </p>
        )}
        <div className={styles.find}>
          <input
            type="search"
            className={styles.input}
            placeholder="Search a city or municipality"
            aria-label="Search a city or municipality"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className={page.secondary}
            disabled={locating}
            onClick={async () => {
              setLocating(true)
              try {
                goTo(await currentPosition(), 16)
              } catch (error) {
                setProblem(
                  error instanceof Error ? error.message : 'Your location couldn’t be found.',
                )
              } finally {
                setLocating(false)
              }
            }}
          >
            {locating ? 'Finding you…' : 'Use my location'}
          </button>
        </div>
        {matches.length > 0 && (
          <ul className={styles.matches} aria-label="Places">
            {matches.map((m) => (
              <li key={m.index}>
                <button
                  type="button"
                  onClick={() => {
                    const [lng, lat] = data.places.municipalities[m.index].center
                    goTo({ lng, lat }, 13)
                    setQuery('')
                  }}
                >
                  <strong>{m.name}</strong> {m.province}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.map}>
          <Map
            ref={map}
            mapLib={maplibre}
            mapStyle={STREET_STYLES[theme]}
            initialViewState={{ longitude: point.lng, latitude: point.lat, zoom: near ? 13 : 4.5 }}
            onMoveStart={() => setMoving(true)}
            onMoveEnd={(event) => {
              const center = event.target.getCenter()
              setPoint({ lng: center.lng, lat: center.lat })
              setMoving(false)
              // A drag or zoom by hand also puts the pin on purpose.
              if (event.originalEvent) setPlaced(true)
            }}
            dragRotate={false}
            attributionControl={{ compact: true }}
          >
            {area && <PlaceOutline outline={area.outline} theme={theme} />}
            <CenterPin lifted={moving} place={placed ? place : null} />
          </Map>
        </div>
        <p className={styles.hint}>
          {area && !pinned
            ? `In ${area.name}. Move the map until the pin is on the spot.`
            : placed
              ? 'Move the map until the pin is on the spot.'
              : 'Search for a place or use your location, then move the map until the pin is on the spot.'}
        </p>
      </section>

      <section className={styles.what} aria-labelledby={`${ids}-what`}>
        <h2 id={`${ids}-what`}>What did you see?</h2>
        <label className={styles.label} htmlFor={`${ids}-body`}>
          Describe it in your own words
        </label>
        <textarea
          id={`${ids}-body`}
          className={styles.textarea}
          rows={7}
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

        <label className={styles.label} htmlFor={`${ids}-kind`}>
          What kind of problem? (optional)
        </label>
        <select
          id={`${ids}-kind`}
          className={styles.input}
          value={kind}
          onChange={(event) => setKind(event.target.value as ReportKind | '')}
        >
          <option value="">Choose one</option>
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        <label className={styles.label} htmlFor={`${ids}-photos`}>
          Photos (optional, up to {MAX_PHOTOS})
        </label>
        <input
          id={`${ids}-photos`}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? [])
            setPhotos(chosen.slice(0, MAX_PHOTOS))
            setProblem(
              chosen.length > MAX_PHOTOS
                ? `Only the first ${MAX_PHOTOS} photos will be sent.`
                : null,
            )
          }}
        />
        <p className={styles.hint}>
          Where a photo was taken is removed from it before it is stored.
        </p>

        <div className={styles.notice}>
          <p>
            <strong>Before you send:</strong> reviewers read every report. If they publish it, they
            first remove names of private persons, faces, house and plate numbers. Who sent it is
            never shown. Please describe what you saw, and don’t accuse anyone by name.
          </p>
        </div>

        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        <button type="submit" className={page.primary} disabled={sending}>
          {sending ? 'Sending…' : 'Send report'}
        </button>
      </section>
    </form>
  )
}

/** The report went through: its code, shown once, and where to follow it. */
function Sent({ code, match }: SentReport) {
  const [copied, setCopied] = useState(false)
  return (
    <section className={styles.sent} aria-labelledby="sent-title">
      <h2 id="sent-title">Your report was sent</h2>
      <p>This is its tracking code. Save it: it’s the only way to follow your report.</p>
      <p className={styles.code} data-testid="tracking-code">
        {code}
      </p>
      <p data-testid="report-match">
        {match ? (
          <>
            It looks like it’s about project <strong>{match.contract_id}</strong>:{' '}
            {match.description}. A reviewer will check.
          </>
        ) : (
          'A reviewer will read it and find the project it’s about.'
        )}
      </p>
      <div className={styles.find}>
        <button
          type="button"
          className={page.secondary}
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => setCopied(true))
          }}
        >
          {copied ? 'Copied' : 'Copy the code'}
        </button>
        <Link to="/track" search={{ code }} className={page.primary}>
          Track it
        </Link>
      </div>
      <p className={styles.hint}>
        This browser also keeps it under “My reports” on the track page.
      </p>
    </section>
  )
}
