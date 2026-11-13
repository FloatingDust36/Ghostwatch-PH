import type { PublicData } from '../data'
import type { Area } from '../state/areaSummary'
import { municipalityName, provinceName, regionName } from './places'

/** The whole country's code; every other place goes by its PSA code. */
export const COUNTRY = 'PH'

/** A place by its code ('PH', or a PSA code) as an area of the map, or null if no place has it. */
export async function areaByCode(data: PublicData, code: string): Promise<Area | null> {
  const { places } = data
  if (code === COUNTRY) return { kind: 'country', name: 'Philippines' }
  let index = places.regions.findIndex((r) => r.psgc === code)
  if (index >= 0) return { kind: 'region', index, name: regionName(places, index) }
  index = places.provinces.findIndex((p) => p.psgc === code)
  if (index >= 0)
    return { kind: 'province', index, name: provinceName(places.provinces[index].name) }
  index = places.municipalities.findIndex((m) => m.psgc === code)
  if (index >= 0) {
    return {
      kind: 'municipality',
      index,
      name: municipalityName(places.municipalities[index].name),
    }
  }
  const barangays = await data.barangays()
  index = barangays.findIndex((b) => b.psgc === code)
  if (index >= 0) {
    const b = barangays[index]
    return { kind: 'barangay', index, municipality: b.municipality, name: `Brgy. ${b.name}` }
  }
  return null
}

/** The code of an area. */
export async function codeOf(data: PublicData, area: Area): Promise<string> {
  const { places } = data
  switch (area.kind) {
    case 'country':
      return COUNTRY
    case 'region':
      return places.regions[area.index].psgc
    case 'province':
      return places.provinces[area.index].psgc
    case 'municipality':
      return places.municipalities[area.index].psgc
    case 'barangay':
      return (await data.barangays())[area.index].psgc
  }
}
