import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useControl, useMap } from 'react-map-gl/maplibre'
import { LEVEL_FROM_ZOOM, levelAt, type Level } from './levels'
import { appZoom, mapZoom, MAX_ZOOM } from './view'
import styles from './ZoomControl.module.css'

/** The levels, closest first (as on the bar: zooming in is up), with their names. */
const LADDER: { level: Level; name: string }[] = [
  { level: 'barangay', name: 'Barangay' },
  { level: 'municipality', name: 'City or municipality' },
  { level: 'province', name: 'Province' },
  { level: 'region', name: 'Region' },
  { level: 'country', name: 'Country' },
]

/**
 * The zoom bar: zoom in, a slider showing (and setting) the zoom in whole steps, zoom out. Beside
 * it, every level the map describes (levels.ts), the one it is on highlighted with the zoom.
 */
export function ZoomControl({ compact = false }: { compact?: boolean } = {}) {
  const { current: ref } = useMap()
  const map = ref?.getMap()
  // GhostWatch's zoom (view.ts): 0 is the whole country on any screen.
  const [zoom, setZoom] = useState(() => (map ? appZoom(map, map.getZoom()) : 0))

  // A MapLibre control whose contents React renders, so it stacks with the other controls.
  const container = useMemo(() => {
    const div = document.createElement('div')
    div.className = `maplibregl-ctrl ${styles.control}`
    return div
  }, [])
  useControl(() => ({ onAdd: () => container, onRemove: () => container.remove() }), {
    position: 'top-right',
  })

  // Only this control re-renders on every frame of a zoom, not the map around it.
  useEffect(() => {
    if (!map) return
    const update = () => setZoom(appZoom(map, map.getZoom()))
    update()
    map.on('zoom', update)
    map.on('resize', update) // the same view is a different share of a resized screen
    return () => {
      map.off('zoom', update)
      map.off('resize', update)
    }
  }, [map])

  const shown = String(Math.round(zoom) || 0) // whole steps (design.md "Zoom scale"); never "-0"
  const atLimit = (limit: number) => shown === String(limit)
  const level = levelAt(Number(shown))
  const levelName = LADDER.find((l) => l.level === level)!.name
  // Passing the browser event marks these as the user's own zooms (like the wheel), so the
  // center pin stays down.
  const gesture = (event: { nativeEvent: Event }) => ({ originalEvent: event.nativeEvent })

  return createPortal(
    <>
      <div className="maplibregl-ctrl-group">
        <button
          type="button"
          className="maplibregl-ctrl-zoom-in"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={atLimit(MAX_ZOOM)}
          onClick={(event) => map?.zoomIn({}, gesture(event))}
        >
          <span className="maplibregl-ctrl-icon" aria-hidden />
        </button>
        <div className={styles.track}>
          {/* The zoom, on the knob itself (a range input's own knob can't hold text). */}
          <output
            className={styles.knob}
            style={{ '--at': Number(shown) / MAX_ZOOM } as CSSProperties}
            data-testid="zoom-level"
            aria-hidden
          >
            {shown}
          </output>
          <input
            type="range"
            className={styles.slider}
            min={0}
            max={MAX_ZOOM}
            step={1}
            value={Math.round(zoom)}
            aria-label="Zoom"
            aria-valuetext={`Zoom ${shown}, ${levelName.toLowerCase()} level`}
            onChange={(event) =>
              map?.jumpTo({ zoom: mapZoom(map, Number(event.target.value)) }, gesture(event))
            }
          />
        </div>
        <button
          type="button"
          className="maplibregl-ctrl-zoom-out"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={atLimit(0)}
          onClick={(event) => map?.zoomOut({}, gesture(event))}
        >
          <span className="maplibregl-ctrl-icon" aria-hidden />
        </button>
      </div>
      {/* The slider already tells screen readers the level; this would announce every frame. */}
      {!compact && (
        <ol className={styles.levels} aria-hidden data-testid="zoom-levels">
          {LADDER.map((l) => (
            <li
              key={l.level}
              className={styles.level}
              data-current={l.level === level || undefined}
              title={`From zoom ${LEVEL_FROM_ZOOM[l.level]}`}
            >
              {l.name}
            </li>
          ))}
        </ol>
      )}
    </>,
    container,
  )
}
