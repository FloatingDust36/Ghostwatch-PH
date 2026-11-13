import type { Barangay, Places } from '../data'
import type { Level } from './levels'
import { municipalityName, provinceName } from './places'

/**
 * The names of the places of the level the map is on (ADR 0040): regions at the country and
 * region levels, then provinces, cities and municipalities, and barangays. From PSA's names, at
 * the centers our own borders give, so a name never disagrees with a border. Bigger places win
 * where names would overlap (priority).
 */
export interface PlaceLabel {
  id: string
  name: string
  position: [number, number]
  /** Higher wins a place on screen: the place's size. */
  priority: number
  /** How much the tilt shrinks a name drawn there (declutter sets it; 1 at the center). The name
   * is drawn that much larger, so every name reads at the same size. */
  scale?: number
}

/** The place the pin already names, left out so its name isn't said twice. */
export type NamedHere = { kind: Level; index: number } | null

/** Barangays only around the map's center (degrees): there are 42,000 of them. */
const BARANGAY_REACH = 0.2

type BBox = [number, number, number, number]
const size = ([west, south, east, north]: BBox) => (east - west) * (north - south)

export function placeLabels(
  places: Places,
  barangays: readonly Barangay[] | null,
  level: Level,
  [lng, lat]: [number, number],
  here: NamedHere = null,
): PlaceLabel[] {
  const skip = (kind: Level, index: number) => here?.kind === kind && here.index === index
  if (level === 'country' || level === 'region') {
    return places.regions
      .map((r, i) => ({ r, i }))
      .filter(({ i }) => !skip('region', i))
      .map(({ r, i }) => ({
        id: `region-${i}`,
        name: (r.label ?? r.name).replace(/\s*\(.*\)\s*$/, ''),
        position: r.center,
        priority: size(r.bbox),
      }))
  }
  if (level === 'province') {
    // Metro Manila's four PSA districts read as one place: one name, at their middle.
    const byName = new Map<string, { centers: [number, number][]; priority: number; i: number }>()
    places.provinces.forEach((p, i) => {
      if (skip('province', i)) return
      const name = provinceName(p.name)
      const entry = byName.get(name) ?? { centers: [], priority: 0, i }
      entry.centers.push(p.center)
      entry.priority += size(p.bbox)
      byName.set(name, entry)
    })
    return [...byName].map(([name, { centers, priority, i }]) => ({
      id: `province-${i}`,
      name,
      position: [
        centers.reduce((s, c) => s + c[0], 0) / centers.length,
        centers.reduce((s, c) => s + c[1], 0) / centers.length,
      ],
      priority,
    }))
  }
  if (level === 'municipality') {
    return places.municipalities
      .map((m, i) => ({ m, i }))
      .filter(({ i }) => !skip('municipality', i))
      .map(({ m, i }) => ({
        id: `municipality-${i}`,
        name: municipalityName(m.name),
        position: m.center,
        priority: size(m.bbox),
      }))
  }
  if (!barangays) return []
  const labels: PlaceLabel[] = []
  barangays.forEach((b, i) => {
    const [x, y] = b.center
    if (Math.abs(x - lng) > BARANGAY_REACH || Math.abs(y - lat) > BARANGAY_REACH) return
    if (skip('barangay', i)) return
    labels.push({ id: `barangay-${i}`, name: b.name, position: b.center, priority: 1 })
  })
  return labels
}

/** Where a place lands on screen, in CSS pixels, and how much a name drawn there shrinks with
 * the tilt (1 at the center of the screen, less toward the horizon); null if behind the camera. */
export type Project = (position: [number, number]) => { x: number; y: number; scale: number } | null

/** Names this far toward a tilted horizon (shrunk below this share of their size) are left out:
 * the land is a sliver there, and the nearer places are what matter. */
const MIN_SCALE = 0.55

/**
 * The names that fit on screen: bigger places first, each kept only if its box (with a little
 * room around it) touches none already kept, only if it's on screen, clear of the edges, and only
 * if it isn't so far toward a tilted horizon that it would be too small to read.
 */
export function declutter(
  labels: readonly PlaceLabel[],
  project: Project,
  size: number,
  [width, height]: [number, number],
  /** Room kept free at the screen's edges for what floats over the map: [top, right, bottom,
   * left] in pixels (the top bar, the map controls). */
  [top, right, bottom, left]: [number, number, number, number] = [0, 0, 0, 0],
): PlaceLabel[] {
  const kept: PlaceLabel[] = []
  const boxes: [number, number, number, number][] = []
  const margin = size * 0.6
  for (const label of [...labels].sort((a, b) => b.priority - a.priority)) {
    const at = project(label.position)
    if (!at || at.scale < MIN_SCALE) continue
    // Drawn at full size wherever it is (the layer scales it back up), so its box is full size.
    const halfWidth = (label.name.length * size * 0.56) / 2 + margin
    const halfHeight = size * 0.7 + margin
    const box: [number, number, number, number] = [
      at.x - halfWidth,
      at.y - halfHeight,
      at.x + halfWidth,
      at.y + halfHeight,
    ]
    if (box[0] < left || box[1] < top || box[2] > width - right || box[3] > height - bottom) {
      continue
    }
    if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) {
      continue
    }
    boxes.push(box)
    kept.push({ ...label, scale: at.scale })
  }
  return kept
}
