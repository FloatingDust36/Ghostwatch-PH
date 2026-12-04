import { useEffect, useState } from 'react'
import { loadPublicData, retryPublicData, type Project, type PublicData } from '../data'
import { NO_MUNICIPALITY, NO_PROVINCE, NO_REGION } from '../data/format'
import type { SiteItem } from './CardDetails'
import { whereText } from './useOpenProject'

/** What the map's card says around a record: its band's name and where each site is. */
export interface DraftCard {
  bandLabel: string
  place: string
  sites: SiteItem[]
}

/** A draft's sites placed by their PSA codes, worded as the map words a published project's. */
async function describe(data: PublicData, record: Project): Promise<DraftCard> {
  const { places } = data
  const barangays = record.sites.some((s) => s.psgc_barangay) ? await data.barangays() : []
  const position = (list: { psgc: string }[], code: string | null, missing: number) => {
    const at = list.findIndex((item) => item.psgc === code)
    return at < 0 ? missing : at
  }
  const sites = record.sites.map((site, k): SiteItem => {
    const municipality = position(places.municipalities, site.psgc_municipality, NO_MUNICIPALITY)
    return {
      row: k,
      place: whereText(
        places,
        barangays.find((b) => b.psgc === site.psgc_barangay)?.name,
        municipality,
        position(places.provinces, site.psgc_province, NO_PROVINCE),
        position(places.regions, site.psgc_region, NO_REGION),
      ),
      work: site.type_of_work ?? site.infra_type ?? 'Work',
      onMap: false, // a draft has no column to show yet
    }
  })
  return {
    bandLabel: data.manifest.lookups.bands[record.band],
    place: sites[0]?.place ?? 'Location not recorded',
    sites,
  }
}

/** The card's words for a draft's record, once the map's place lists have loaded. */
export function useDraftCard(record: Project | undefined): DraftCard | null {
  const [loaded, setLoaded] = useState<{ of: Project; card: DraftCard } | null>(null)
  useEffect(() => {
    if (!record) return
    let live = true
    loadPublicData()
      .then((data) => describe(data, record))
      .then((card) => live && setLoaded({ of: record, card }))
      .catch(() => retryPublicData()) // the card shows without its place until a next visit
    return () => {
      live = false
    }
  }, [record])
  return loaded && loaded.of.contract_id === record?.contract_id ? loaded.card : null
}
