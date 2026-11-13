import { useEffect, useMemo, useRef, useState } from 'react'
import type { AreaKind, Lines, MunicipalityOutline, Places, PublicData } from '../data'
import type { Level } from './levels'

/** A piece of one level's lines, drawn as one layer: the whole level, or one square of it. */
export interface BorderChunk {
  id: string
  lines: Lines
}

/**
 * Levels with too many lines to draw all at once (building them would freeze the page): split
 * into squares of `cell` degrees, and only the squares within `reach` of the map's center drawn.
 * At these levels the view is never wider than that.
 */
const SQUARES: Partial<Record<AreaKind, { cell: number; reach: number }>> = {
  municipality: { cell: 0.25, reach: 4 },
  barangay: { cell: 0.05, reach: 4 },
}

const squaresOf = new WeakMap<Lines, Map<string, Lines>>()

/** One level's lines by square (each line in the square of its first point), built once. */
function bySquare(lines: Lines, cell: number): Map<string, Lines> {
  let squares = squaresOf.get(lines)
  if (!squares) {
    squares = new Map()
    for (const line of lines) {
      const [lng, lat] = line[0]
      const key = `${Math.floor(lng / cell)},${Math.floor(lat / cell)}`
      const square = squares.get(key)
      if (square) square.push(line)
      else squares.set(key, [line])
    }
    squaresOf.set(lines, squares)
  }
  return squares
}

/** The lines to draw now: the zoom's level, around the map's center where it has many. */
export function bordersInView(
  borders: Partial<Record<AreaKind, Lines>>,
  level: Level,
  [lng, lat]: [number, number],
): BorderChunk[] {
  if (level === 'country') return []
  const lines = borders[level]
  if (!lines) return []
  const squares = SQUARES[level]
  if (!squares) return [{ id: `borders-${level}`, lines }]
  const index = bySquare(lines, squares.cell)
  const x = Math.floor(lng / squares.cell)
  const y = Math.floor(lat / squares.cell)
  const chunks: BorderChunk[] = []
  for (let dx = -squares.reach; dx <= squares.reach; dx++) {
    for (let dy = -squares.reach; dy <= squares.reach; dy++) {
      const key = `${x + dx},${y + dy}`
      const square = index.get(key)
      if (square) chunks.push({ id: `borders-${level}-${key}`, lines: square })
    }
  }
  return chunks
}

const LEVELS: AreaKind[] = ['region', 'province', 'municipality', 'barangay']

/** How long after the map opens the other levels' lines start loading. */
const PREFETCH_AFTER_MS = 3000

/**
 * The lines between places, by level (design.md "Zoom levels"), as loaded so far. The level in
 * view first; the rest a moment later, in the background, so moving between levels is instant.
 * The map draws only the zoom's level (layers.ts).
 */
export function useLevelBorders(
  data: PublicData,
  /** The level the view is on now, or null before the map has loaded. */
  level: Level | null,
): Partial<Record<AreaKind, Lines>> {
  const [lines, setLines] = useState<Partial<Record<AreaKind, Lines>>>({})
  const [prefetch, setPrefetch] = useState(false)
  const opened = level !== null // a big file fetched sooner would hold up the map's first load
  useEffect(() => {
    if (!opened) return
    const timer = setTimeout(() => setPrefetch(true), PREFETCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [opened])

  const now = level === null || level === 'country' ? null : level
  useEffect(() => {
    const kinds = prefetch ? LEVELS : now ? [now] : []
    let cancelled = false
    for (const kind of kinds) {
      // Each file is fetched once (the data layer keeps it); this just collects them.
      void data.borders(kind).then((loaded) => {
        if (!cancelled && loaded)
          setLines((current) => (current[kind] ? current : { ...current, [kind]: loaded }))
      })
    }
    return () => {
      cancelled = true
    }
  }, [data, now, prefetch])
  return lines
}

/** At the barangay level, the exact lines are drawn for the cities and municipalities this far
 * around the map's center (degrees): about what a tilted barangay view shows. */
const DETAIL_REACH = 0.12

/** The cities and municipalities whose box comes within DETAIL_REACH of a point. */
export function municipalitiesNear(places: Places, [lng, lat]: [number, number]): number[] {
  const near: number[] = []
  places.municipalities.forEach((m, i) => {
    const [west, south, east, north] = m.bbox
    if (
      west <= lng + DETAIL_REACH &&
      east >= lng - DETAIL_REACH &&
      south <= lat + DETAIL_REACH &&
      north >= lat - DETAIL_REACH
    ) {
      near.push(i)
    }
  })
  return near
}

/** Every barangay's exact border in a city's or municipality's full-detail file, as lines. */
export function barangayLines(town: MunicipalityOutline): Lines {
  return (town.barangays ?? []).flatMap((barangay) => barangay.polygons.flat())
}

/**
 * The exact barangay lines around the map's center (ADR 0040), from the same full-detail files the
 * focus outline is drawn from, so the two always coincide. One chunk per city or municipality,
 * kept once loaded. `complete` turns true once every one around the center has arrived; until then
 * the map keeps the simplified lines, so there is never a gap or a doubled line.
 */
export function useExactBarangayLines(
  data: PublicData,
  /** The map's center while it is at the barangay level; null at any other level. */
  center: [number, number] | null,
): { chunks: BorderChunk[]; complete: boolean } {
  const [loaded, setLoaded] = useState<ReadonlyMap<number, Lines>>(new Map())
  // A coarse center, so a small move doesn't recompute which places are near.
  const key = center ? `${center[0].toFixed(2)},${center[1].toFixed(2)}` : null
  const near = useMemo(
    () =>
      key ? municipalitiesNear(data.places, key.split(',').map(Number) as [number, number]) : [],
    [data, key],
  )
  // Each file is asked for once; a failed one may be asked for again later.
  const requested = useRef(new Set<number>())
  useEffect(() => {
    for (const index of near) {
      if (requested.current.has(index)) continue
      requested.current.add(index)
      data
        .outline('municipality', index)
        .then((outline) => {
          const lines = outline ? barangayLines(outline as MunicipalityOutline) : []
          setLoaded((current) => new Map(current).set(index, lines))
        })
        .catch(() => requested.current.delete(index))
    }
  }, [data, near])
  return useMemo(
    () => ({
      chunks: near
        .filter((index) => loaded.get(index)?.length)
        .map((index) => ({ id: `borders-barangay-exact-${index}`, lines: loaded.get(index)! })),
      complete: near.length > 0 && near.every((index) => loaded.has(index)),
    }),
    [near, loaded],
  )
}
