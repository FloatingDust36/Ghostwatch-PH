import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Marker, useControl, useMap } from 'react-map-gl/maplibre'
import { insidePhilippinesArea, locationProblem } from './location'
import { mapZoom } from './view'
import { Busy } from '../components/Busy'
import styles from './MyLocation.module.css'

/**
 * "My location": a map control that shows your position as a dot and follows it. The position
 * comes from the browser and stays on the device; nothing is sent anywhere.
 */
export function MyLocation({
  onNotice,
  startSignal = 0,
  onArrive,
}: {
  onNotice: (message: string) => void
  /** Increase to start following from outside (e.g. the report form's "Use my location"). */
  startSignal?: number
  /** Where the map goes on the first fix (your barangay, like a search); without it, street level. */
  onArrive?: (here: { lng: number; lat: number }) => void
}) {
  const { current: map } = useMap()
  const [following, setFollowing] = useState(false)
  const [position, setPosition] = useState<{ lng: number; lat: number } | null>(null)
  const watch = useRef<number | null>(null)
  const centered = useRef(false)
  const known = useRef(false) // a position has arrived since following started
  const arrive = useRef(onArrive)
  useEffect(() => {
    arrive.current = onArrive
  })

  // A MapLibre control whose contents React renders, so it stacks with the other controls.
  const container = useMemo(() => {
    const div = document.createElement('div')
    div.className = 'maplibregl-ctrl'
    div.style.position = 'relative' // for the "Finding you…" note beside the button
    return div
  }, [])
  useControl(() => ({ onAdd: () => container, onRemove: () => container.remove() }), {
    position: 'top-right',
  })

  const stop = useCallback(() => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
    watch.current = null
    known.current = false
    setFollowing(false)
    setPosition(null)
  }, [])

  useEffect(() => stop, [stop]) // stop watching when the map goes away

  const start = () => {
    if (!('geolocation' in navigator)) {
      onNotice('This browser can’t share its location.')
      return
    }
    setFollowing(true)
    centered.current = false
    watch.current = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const here = { lng: coords.longitude, lat: coords.latitude }
        if (!insidePhilippinesArea(here.lng, here.lat)) {
          onNotice('You seem to be outside the Philippines, so the map stays here.')
          stop()
          return
        }
        known.current = true
        setPosition(here)
        if (!centered.current && map) {
          centered.current = true
          if (arrive.current) arrive.current(here)
          else {
            const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
            map.flyTo({
              center: [here.lng, here.lat],
              zoom: Math.max(map.getZoom(), mapZoom(map, 10)), // street level
              duration: still ? 0 : 1600,
            })
          }
        }
      },
      (error) => {
        // Once we know where you are, a slow or missing update keeps the dot where it was (a
        // computer without GPS often has nothing new for a while); only a refusal ends it.
        if (known.current && error.code !== error.PERMISSION_DENIED) return
        onNotice(locationProblem(error.code))
        stop()
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
    )
  }

  // Keep the latest start() for the signal below, without re-running it on every render.
  const startRef = useRef(start)
  useEffect(() => {
    startRef.current = start
  })
  useEffect(() => {
    if (startSignal > 0) startRef.current()
  }, [startSignal])

  // Asked, and waiting for the first fix: the button turns a ring, and a note beside it says so.
  const finding = following && !position
  const label = finding
    ? 'Finding you… (press to stop)'
    : following
      ? 'Stop showing my location'
      : 'Show my location'
  return (
    <>
      {createPortal(
        <>
          <div className="maplibregl-ctrl-group">
            <button
              type="button"
              className={styles.button}
              data-following={following}
              data-finding={finding}
              aria-pressed={following}
              aria-label={label}
              title={label}
              onClick={following ? stop : start}
            >
              <span className={styles.icon} aria-hidden />
            </button>
          </div>
          {finding && (
            <p className={styles.finding} role="status">
              <Busy>Finding you…</Busy>
            </p>
          )}
        </>,
        container,
      )}
      {position && (
        <Marker longitude={position.lng} latitude={position.lat} anchor="center">
          <span className={styles.dot} role="img" aria-label="Your location" />
        </Marker>
      )}
    </>
  )
}
