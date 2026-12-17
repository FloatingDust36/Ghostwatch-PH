import type { Barangay, Places } from '../data'
import { municipalityName, provinceName } from '../map/places'
import { normalize } from '../map/municipalities'

export interface AreaMatch {
  index: number // into places.regions or places.provinces
  name: string // "Central Luzon (Region III)", "Bulacan"
  where: string // "Philippines", "Central Luzon (Region III)"
}

/** Other names people search a region by. */
const REGION_ALIASES: Record<string, string[]> = {
  'National Capital Region': ['Metro Manila'],
}

/** How well a name matches: 0 exact, 1 starts with it, 2 a word starts with it; or null. */
function nameScore(name: string, q: string): number | null {
  const n = normalize(name)
  if (n === q) return 0
  if (n.startsWith(q)) return 1
  if (n.split(' ').some((word) => word.startsWith(q))) return 2
  return null
}

/** Regions whose label, DPWH name, or other names match what was typed. */
export function searchRegions(places: Places, query: string, limit = 2): AreaMatch[] {
  const q = normalize(query)
  if (q.length < 2) return []
  return places.regions
    .flatMap((region, index) => {
      const names = [region.label, region.name, ...(REGION_ALIASES[region.name] ?? [])]
      const scores = names.map((n) => nameScore(n, q)).filter((s) => s !== null)
      return scores.length ? [{ index, score: Math.min(...scores) }] : []
    })
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map(({ index }) => ({ index, name: places.regions[index].label, where: 'Philippines' }))
}

/**
 * Provinces whose name matches what was typed. Only real provinces: not Metro Manila's four
 * districts (Metro Manila is found as its region) nor the places' stand-ins with no PSA code.
 */
export function searchProvinces(places: Places, query: string, limit = 2): AreaMatch[] {
  const q = normalize(query)
  if (q.length < 2) return []
  return places.provinces
    .flatMap((province, index) => {
      if (!province.psgc || province.name.startsWith('Metropolitan Manila')) return []
      const score = nameScore(province.name, q)
      return score === null ? [] : [{ index, score }]
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        places.provinces[a.index].name.localeCompare(places.provinces[b.index].name),
    )
    .slice(0, limit)
    .map(({ index }) => {
      const province = places.provinces[index]
      return {
        index,
        name: provinceName(province.name),
        where: places.regions[province.region]?.label ?? '',
      }
    })
}

export interface BarangayMatch {
  index: number // into barangays
  name: string // "Brgy. Santo Niño (Pob.)"
  where: string // "Malolos City, Bulacan"
}

/** Barangays whose name matches what was typed; names that start with it come first. */
export function searchBarangays(
  places: Places,
  barangays: readonly Barangay[],
  query: string,
  limit = 4,
): BarangayMatch[] {
  const q = normalize(query)
  if (q.length < 3) return [] // too short: thousands of barangays would match
  const hits: { score: number; index: number }[] = []
  barangays.forEach((b, index) => {
    const name = normalize(b.name)
    if (name.startsWith(q)) hits.push({ score: 0, index })
    else if (name.includes(` ${q}`)) hits.push({ score: 1, index })
  })
  return hits
    .sort(
      (a, b) => a.score - b.score || barangays[a.index].name.localeCompare(barangays[b.index].name),
    )
    .slice(0, limit)
    .map(({ index }) => {
      const b = barangays[index]
      const entry = places.municipalities[b.municipality]
      const province = places.provinces[entry.province]
      return {
        index,
        name: `Brgy. ${b.name}`,
        where: `${municipalityName(entry.name)}, ${provinceName(province?.name ?? '')}`,
      }
    })
}

/** Something typed that could be a contract ID: letters and digits (and dashes), with a digit. */
export function looksLikeId(query: string): boolean {
  const q = query.trim()
  return q.length >= 4 && /^[A-Za-z0-9-]+$/.test(q) && /\d/.test(q)
}

/** Contract IDs equal to, then starting with, what was typed (ignoring capitals). */
export function matchIds(ids: readonly string[], query: string, limit = 3): number[] {
  const q = query.trim().toUpperCase()
  if (!looksLikeId(q)) return []
  const exact: number[] = []
  const prefix: number[] = []
  for (let i = 0; i < ids.length && prefix.length < limit; i++) {
    if (ids[i] === q) exact.push(i)
    else if (ids[i].startsWith(q)) prefix.push(i)
  }
  return [...exact, ...prefix].slice(0, limit)
}

/**
 * Projects whose description contains every typed word. Ranked by how many words match at the
 * start of a word ("sea" in "SEAWALL" beats "sea" inside "OVERSEAS"), then by index.
 * `lines` are already normalized (see normalize()).
 */
export function searchDescriptions(lines: readonly string[], query: string, limit = 6): number[] {
  const words = normalize(query)
    .split(' ')
    .filter((w) => w.length >= 2)
  if (words.length === 0) return []
  const hits: { score: number; index: number }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!words.every((w) => line.includes(w))) continue
    const padded = ` ${line}`
    hits.push({ score: words.filter((w) => padded.includes(` ${w}`)).length, index: i })
  }
  return hits
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((h) => h.index)
}
