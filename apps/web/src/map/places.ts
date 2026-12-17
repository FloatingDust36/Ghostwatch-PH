import type { Barangay, Outline, Places } from '../data'
import { levelAt } from './levels'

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
  private readonly outlines: readonly Outline[]

  constructor(outlines: readonly Outline[]) {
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

export function insideOutline(lng: number, lat: number, outline: Outline): boolean {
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

/** A city's or municipality's name as people say it: "City of Malolos" -> "Malolos City". */
export function municipalityName(name: string): string {
  const plain = name.replace(/\s*\(.*\)\s*$/, '')
  return plain.startsWith('City of ') ? `${plain.slice('City of '.length)} City` : plain
}

/** The four NCR "districts" in the PSGC read as Metro Manila to most people. */
export function provinceName(name: string): string {
  return name.startsWith('Metropolitan Manila') ? 'Metro Manila' : name
}

/**
 * A city outside any province (all of NCR, and highly urbanized and independent component
 * cities): the places list it in its geographic province, but PSA codes it on its own.
 */
export function isIndependentCity(places: Places, municipality: number): boolean {
  const entry = places.municipalities[municipality]
  const province = places.provinces[entry.province]
  return !province.psgc || entry.psgc.slice(0, 5) !== province.psgc.slice(0, 5)
}

/** A region's readable name ("Central Luzon (Region III)"), falling back to DPWH's. */
export function regionName(places: Places, region: number): string {
  const r = places.regions[region]
  return r ? (r.label ?? r.name) : 'Philippines'
}

export interface PlaceLookup {
  places: Places
  barangays: readonly Barangay[]
  /** Null while the borders load, or if the snapshot has none: then names are approximate. */
  index: BarangayIndex | null
}

/**
 * The barangay at a spot: the one whose border contains it, else the nearest (a gap between
 * simplified borders, or the sea). At sea it is the coast the center pin names ("Off the coast
 * of …"), so the pin and the area summary describe the same place. Undefined with no barangays.
 */
export function barangayAt(
  { barangays, index }: PlaceLookup,
  lng: number,
  lat: number,
): number | undefined {
  const inside = index ? index.find(lng, lat) : undefined
  if (inside !== undefined) return inside
  const nearest = nearestBarangay(barangays, lng, lat)
  return nearest < 0 ? undefined : nearest
}

/**
 * The name for a spot, at the level the zoom is on (levels.ts): the barangay, the city or
 * municipality, the province (or the city itself, if it's in no province), the region, or the
 * country.
 */
export function describePlace(
  { places, barangays, index }: PlaceLookup,
  lng: number,
  lat: number,
  zoom: number,
): PlaceName {
  const inside = index ? index.find(lng, lat) : undefined
  // A spot that falls in no barangay border but is on land gets the nearest barangay's name.
  const onLand =
    inside !== undefined ||
    index === null ||
    (places.country ? insideOutline(lng, lat, places.country) : false)
  const b = barangays[inside ?? nearestBarangay(barangays, lng, lat)]
  if (!b) return { primary: 'Philippines', onLand }

  const entry = places.municipalities[b.municipality]
  const province = places.provinces[entry.province]
  const region = regionName(places, province.region)
  const independent = isIndependentCity(places, b.municipality)
  const municipalityLine = `${municipalityName(entry.name)}, ${provinceName(province.name)}`
  const level = levelAt(zoom)

  if (!onLand) {
    return level === 'country' || level === 'region'
      ? { primary: 'Philippine waters', secondary: region, onLand }
      : { primary: 'Off the coast', secondary: `of ${municipalityLine}`, onLand }
  }
  switch (level) {
    case 'barangay':
      return { primary: `Brgy. ${b.name}`, secondary: municipalityLine, onLand }
    case 'municipality':
      return {
        primary: municipalityName(entry.name),
        secondary: provinceName(province.name),
        onLand,
      }
    case 'province':
      return independent
        ? { primary: municipalityName(entry.name), secondary: region, onLand }
        : { primary: provinceName(province.name), secondary: region, onLand }
    case 'region':
      return { primary: region, secondary: 'Philippines', onLand }
    case 'country':
      return { primary: 'Philippines', secondary: region, onLand }
  }
}
