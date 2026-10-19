import { useEffect, useState } from 'react'
import type { AreaKind, Lines, PublicData } from '../data'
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
