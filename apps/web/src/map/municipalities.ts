import type { Places } from '../data'
import { municipalityName, provinceName } from './places'

/** A city or municipality found by search (PSA's level below the province). */
export interface MunicipalityMatch {
  index: number // into places.municipalities
  name: string // as people say it: "Malolos City"
  province: string
}

/** Lowercase, without accents or punctuation: "Las Piñas" and "las pinas" compare equal. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * A few well-known cities across the country, offered before anything is typed. Official PSGC
 * names, without suffixes like "(Capital)".
 */
export const SUGGESTED_MUNICIPALITIES = [
  'Quezon City',
  'City of Manila',
  'City of Cebu',
  'City of Davao',
  'City of Iloilo',
  'City of Baguio',
]

function match(places: Places, index: number): MunicipalityMatch {
  const entry = places.municipalities[index]
  return {
    index,
    name: municipalityName(entry.name),
    province: provinceName(places.provinces[entry.province]?.name ?? ''),
  }
}

/** Cities and municipalities whose name (or province) matches what was typed, best first. */
export function searchMunicipalities(
  places: Places,
  query: string,
  limit = 6,
): MunicipalityMatch[] {
  const q = normalize(query)
  if (!q) return []
  const scored: { score: number; match: MunicipalityMatch }[] = []
  places.municipalities.forEach((_, index) => {
    const m = match(places, index)
    const name = normalize(m.name)
    const province = normalize(m.province)
    let score: number
    if (name === q) score = 0
    else if (name.startsWith(q)) score = 1
    else if (name.split(' ').some((word) => word.startsWith(q))) score = 2
    else if (name.includes(q)) score = 3
    else if (province.startsWith(q)) score = 4
    else return
    scored.push({ score, match: m })
  })
  return scored
    .sort((a, b) => a.score - b.score || a.match.name.localeCompare(b.match.name))
    .slice(0, limit)
    .map((s) => s.match)
}

/** The suggested cities that exist in this snapshot, in the suggested order. */
export function suggestedMunicipalities(places: Places): MunicipalityMatch[] {
  return SUGGESTED_MUNICIPALITIES.flatMap((wanted) => {
    const index = places.municipalities.findIndex((t) => t.name.split(' (')[0] === wanted)
    return index === -1 ? [] : [match(places, index)]
  })
}
