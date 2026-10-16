import type { Barangay, BarangayOutline, Places } from '../data'

/** What the center pin says: e.g. "Brgy. Cofradia" / "Malolos City, Bulacan". */
export interface PlaceName {
  primary: string
  secondary?: string
  /** False when the spot is in the sea and the name is the nearest coast. */
  onLand: boolean
}

const CELL = 0.05 // degrees, about 5.5 km: each grid cell lists the borders that reach into it

/** Which barangay border contains a point, checking only the few borders near it. */
export class BarangayIndex {
  private readonly cells = new Map<string, number[]>()
  private readonly outlines: readonly BarangayOutline[]

  constructor(outlines: readonly BarangayOutline[]) {
    this.outlines = outlines
    outlines.forEach((outline, i) => {
      const [west, south, east, north] = outline.bbox
      for (let x = Math.floor(west / CELL); x <= Math.floor(east / CELL); x++) {
        for (let y = Math.floor(south / CELL); y <= Math.floor(north / CELL); y++) {
          const key = `${x},${y}`
          const list = this.cells.get(key)
          if (list) list.push(i)
          else this.cells.set(key, [i])
        }
      }
    })
  }

  find(lng: number, lat: number): number | undefined {
    const candidates = this.cells.get(`${Math.floor(lng / CELL)},${Math.floor(lat / CELL)}`)
    for (const i of candidates ?? []) {
      const [west, south, east, north] = this.outlines[i].bbox
      if (lng < west || lng > east || lat < south || lat > north) continue
      if (insideOutline(lng, lat, this.outlines[i])) return i
    }
    return undefined
  }
}

/** Ray casting: does a horizontal ray from the point cross the ring an odd number of times? */
export function insideRing(lng: number, lat: number, ring: readonly [number, number][]): boolean {
  let inside = false
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [xa, ya] = ring[a]
    const [xb, yb] = ring[b]
    if (ya > lat !== yb > lat && lng < ((xb - xa) * (lat - ya)) / (yb - ya) + xa) inside = !inside
  }
  return inside
}

export function insideOutline(lng: number, lat: number, outline: BarangayOutline): boolean {
  return outline.polygons.some(
    ([outer, ...holes]) =>
      insideRing(lng, lat, outer) && !holes.some((hole) => insideRing(lng, lat, hole)),
  )
}

/** The barangay whose center is closest (distances corrected for longitude shrinking). */
export function nearestBarangay(barangays: readonly Barangay[], lng: number, lat: number): number {
  const scale = Math.cos((lat * Math.PI) / 180) ** 2
  let best = -1
  let bestDistance = Infinity
  for (let i = 0; i < barangays.length; i++) {
    const [x, y] = barangays[i].center
    const distance = (x - lng) ** 2 * scale + (y - lat) ** 2
    if (distance < bestDistance) [best, bestDistance] = [i, distance]
  }
  return best
}

/** "City of Malolos (Capital)" -> "Malolos City"; "Quezon City" stays as it is. */
export function townName(name: string): string {
  const plain = name.replace(/\s*\(.*\)\s*$/, '')
  return plain.startsWith('City of ') ? `${plain.slice('City of '.length)} City` : plain
}

/** The four NCR "districts" in the PSGC read as Metro Manila to most people. */
export function provinceName(name: string): string {
  return name.startsWith('Metropolitan Manila') ? 'Metro Manila' : name
}

export interface PlaceLookup {
  places: Places
  barangays: readonly Barangay[]
  /** Null while the borders load, or if the snapshot has none: then names are approximate. */
  index: BarangayIndex | null
}

/** The name for a spot, at the level of detail that suits the zoom. */
export function describePlace(
  { places, barangays, index }: PlaceLookup,
  lng: number,
  lat: number,
  zoom: number,
): PlaceName {
  const inside = index ? index.find(lng, lat) : undefined
  // The published borders are simplified enough to leave gaps between small city barangays;
  // a spot in a gap is still on land, so it gets the nearest barangay's name.
  const onLand =
    inside !== undefined ||
    index === null ||
    (places.country ? insideOutline(lng, lat, places.country) : false)
  const b = barangays[inside ?? nearestBarangay(barangays, lng, lat)]
  if (!b) return { primary: 'Philippines', onLand }

  const town = places.municipalities[b.municipality]
  const province = places.provinces[town.province]
  const region = places.regions[province.region]?.name ?? 'Philippines'
  const townLine = `${townName(town.name)}, ${provinceName(province.name)}`

  if (!onLand) {
    return zoom < 8
      ? { primary: 'Philippine waters', secondary: region, onLand }
      : { primary: 'Off the coast', secondary: `of ${townLine}`, onLand }
  }
  if (zoom >= 11) return { primary: `Brgy. ${b.name}`, secondary: townLine, onLand }
  if (zoom >= 8) {
    return { primary: townName(town.name), secondary: provinceName(province.name), onLand }
  }
  if (zoom >= 6.5) return { primary: provinceName(province.name), secondary: region, onLand }
  return { primary: region, secondary: 'Philippines', onLand }
}
