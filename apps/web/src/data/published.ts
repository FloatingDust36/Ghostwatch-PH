import {
  NO_BARANGAY,
  NO_MUNICIPALITY,
  NO_PIN,
  NO_PROVINCE,
  NO_REGION,
  RED_FLAG_CODES,
} from './format'
import type { Project, Projects, Sites } from './format'
import type { PublicData } from './publicData'

/**
 * A project an administrator published from the admin screen: its card record,
 * its row in the projects table, and its sites with places by PSA code. Built by
 * packages/core ghostwatch_core/ledger/record.py published_entry.
 */
export interface PublishedEntry {
  format: 1
  record: Project
  row: {
    award: number | null
    red_flags: string[]
    band: number
    category_group: string
    status: string
  }
  sites: {
    lng: number | null
    lat: number | null
    water: number
    barangay: string | null
    municipality: string | null
    province: string | null
    region: string | null
  }[]
}

export interface Published {
  contract_id: string
  entry: PublishedEntry
}

/**
 * The public data with published projects merged in: one with a contract ID already in the files
 * replaces it, a new one is added at the end. Everything else is the files' own.
 */
export async function withPublished(data: PublicData, published: Published[]): Promise<PublicData> {
  const usable = published.filter(({ contract_id: id, entry }) => {
    const record = entry?.record
    return (
      entry?.format === 1 &&
      record?.contract_id === id &&
      Array.isArray(record.sites) &&
      Array.isArray(record.bidders) &&
      Array.isArray(record.red_flags) &&
      Array.isArray(entry.sites) &&
      entry.sites.length === record.sites.length
    )
  })
  if (usable.length === 0) return data

  const [ids, descriptions] = await Promise.all([data.ids(), data.descriptions()])
  const index = new Map(ids.map((id, i) => [id, i]))
  const allIds = [...ids]
  const allDescriptions = [...descriptions]
  const entryAt = new Map<number, PublishedEntry>()
  for (const { contract_id: id, entry } of usable) {
    let i = index.get(id)
    if (i === undefined) {
      i = allIds.length
      allIds.push(id)
      allDescriptions.push(entry.record.description ?? '')
      index.set(id, i)
    } else {
      allDescriptions[i] = entry.record.description ?? allDescriptions[i]
    }
    entryAt.set(i, entry)
  }

  const { lookups } = data.manifest
  // A project processed today can carry a red flag the map's files were built without: the
  // newer codes join the list in their own order, so each keeps its place as its bit.
  for (const code of RED_FLAG_CODES.slice(lookups.red_flags.length)) lookups.red_flags.push(code)
  const count = allIds.length
  const old = data.projects
  const projects: Projects = {
    count,
    award: grow(old.award, count),
    redFlags: grow(old.redFlags, count),
    band: grow(old.band, count),
    categoryGroup: grow(old.categoryGroup, count),
    status: grow(old.status, count),
  }
  const other = Math.max(0, lookups.category_groups.indexOf('Other'))
  for (const [i, entry] of entryAt) {
    projects.award[i] = entry.row.award ?? Number.NaN
    projects.redFlags[i] = entry.row.red_flags.reduce((bits, code) => {
      const k = lookups.red_flags.indexOf(code as (typeof lookups.red_flags)[number])
      return k < 0 ? bits : (bits | (1 << k)) >>> 0
    }, 0)
    // From its red flags, so a project published under older bands reads as today's.
    projects.band[i] = projects.redFlags[i] ? 1 : 0
    const group = lookups.category_groups.indexOf(entry.row.category_group)
    projects.categoryGroup[i] = group < 0 ? other : group
    projects.status[i] = Math.max(0, lookups.statuses.indexOf(entry.row.status))
  }

  const sites = await mergeSites(data, entryAt, count)
  let mapped = 0
  for (let i = 0; i < count; i++) {
    for (let row = sites.start[i]; row < sites.start[i + 1]; row++) {
      if (sites.water[row] !== NO_PIN) {
        mapped++
        break
      }
    }
  }

  const idIndex = new Map(allIds.map((id, i) => [id, i]))
  return {
    ...data,
    manifest: {
      ...data.manifest,
      counts: { projects: count, sites: sites.count, mapped, unmapped: count - mapped },
    },
    projects,
    sites,
    async project(i) {
      const entry = entryAt.get(i)
      if (entry) return entry.record
      return data.project(i)
    },
    indexOf: async (contractId) => idIndex.get(contractId),
    ids: async () => allIds,
    descriptions: async () => allDescriptions,
  }
}

function grow<T extends Float32Array | Uint32Array | Uint8Array>(array: T, count: number): T {
  const out = new (array.constructor as new (n: number) => T)(count)
  out.set(array)
  return out
}

/** The sites table rebuilt in project order, published projects' sites in place of the old. */
async function mergeSites(
  data: PublicData,
  entryAt: Map<number, PublishedEntry>,
  count: number,
): Promise<Sites> {
  const old = data.sites
  const oldCount = data.projects.count
  let total = 0
  for (let i = 0; i < count; i++) {
    const entry = entryAt.get(i)
    total += entry ? entry.sites.length : i < oldCount ? old.start[i + 1] - old.start[i] : 0
  }

  const byCode = (list: { psgc: string }[]) => new Map(list.map((p, k) => [p.psgc, k]))
  const regions = byCode(data.places.regions)
  const provinces = byCode(data.places.provinces)
  const municipalities = byCode(data.places.municipalities)
  const needBarangays = [...entryAt.values()].some((e) => e.sites.some((s) => s.barangay))
  const barangays = needBarangays
    ? byCode([...(await data.barangays())])
    : new Map<string, number>()
  const at = (list: Map<string, number>, code: string | null, missing: number) =>
    (code ? list.get(code) : undefined) ?? missing

  const sites: Sites = {
    count: total,
    lng: new Float32Array(total),
    lat: new Float32Array(total),
    project: new Uint32Array(total),
    barangay: new Uint16Array(total),
    municipality: new Uint16Array(total),
    province: new Uint8Array(total),
    region: new Uint8Array(total),
    water: new Uint8Array(total),
    start: new Uint32Array(count + 1),
  }
  let row = 0
  for (let i = 0; i < count; i++) {
    sites.start[i] = row
    const entry = entryAt.get(i)
    if (entry) {
      for (const site of entry.sites) {
        const pinned = site.lng !== null && site.lat !== null
        sites.lng[row] = pinned ? site.lng! : Number.NaN
        sites.lat[row] = pinned ? site.lat! : Number.NaN
        sites.project[row] = i
        const municipalityIndex = at(municipalities, site.municipality, NO_MUNICIPALITY)
        sites.barangay[row] = at(barangays, site.barangay, NO_BARANGAY)
        sites.municipality[row] = municipalityIndex
        if (municipalityIndex !== NO_MUNICIPALITY) {
          // As the map's files count it: under the province and region its places list it in
          // (a city in no province under the province it lies in), so area counts nest.
          const province = data.places.municipalities[municipalityIndex].province
          sites.province[row] = province
          sites.region[row] = data.places.provinces[province]?.region ?? NO_REGION
        } else {
          sites.province[row] = at(provinces, site.province, NO_PROVINCE)
          sites.region[row] = at(regions, site.region, NO_REGION)
        }
        sites.water[row] = pinned ? site.water : NO_PIN
        row++
      }
    } else if (i < oldCount) {
      for (let r = old.start[i]; r < old.start[i + 1]; r++) {
        sites.lng[row] = old.lng[r]
        sites.lat[row] = old.lat[r]
        sites.project[row] = i
        sites.barangay[row] = old.barangay[r]
        sites.municipality[row] = old.municipality[r]
        sites.province[row] = old.province[r]
        sites.region[row] = old.region[r]
        sites.water[row] = old.water[r]
        row++
      }
    }
  }
  sites.start[count] = row
  return sites
}
