import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MapRef } from 'react-map-gl/maplibre'
import {
  NO_MUNICIPALITY,
  NO_PROVINCE,
  NO_REGION,
  type AreaKind,
  type Outline,
  type Project,
  type PublicData,
} from '../data'
import type { PlaceFocus } from '../map/focus'
import type { MappedSites } from '../map/layers'
import { municipalityName, provinceName, type PlaceLookup } from '../map/places'
import { flyToArea, mapZoom } from '../map/view'
import type { ScreenPoint } from './ProjectCard'

type BBox = [number, number, number, number]

/** How close a fit to a place may come (GhostWatch's zoom): a small barangay may come closer. */
export const FIT_UP_TO: Record<AreaKind, number> = {
  region: 9,
  province: 9,
  municipality: 9,
  barangay: 12,
}

/**
 * A place's border (fetched; the same file the focus draws) and its box, or null if neither is
 * known. A place with no published border still has its box from the places list.
 */
export async function placeShape(
  data: PublicData,
  kind: AreaKind,
  index: number,
): Promise<{ outline: Outline | null; bbox: BBox } | null> {
  const outline = await data.outline(kind, index)
  const listed =
    kind === 'region'
      ? data.places.regions[index]
      : kind === 'province'
        ? data.places.provinces[index]
        : kind === 'municipality'
          ? data.places.municipalities[index]
          : undefined
  const bbox = outline?.bbox ?? listed?.bbox
  return bbox ? { outline, bbox } : null
}

/** The map's center now, as [lng, lat]: where a focus starting now calls home. */
export function centerOf(map: MapRef): [number, number] {
  const { lng, lat } = map.getCenter()
  return [lng, lat]
}

export interface OpenProject {
  index: number
  /** The site in view (a site row): the column clicked, or the first one on the map. */
  site: number | null
  /** Where on screen it was clicked; null when opened from a link. */
  from: ScreenPoint | null
  /** The full record, or null while it loads. */
  project: Project | null
}

/** A project's site rows that are on the map. */
export function pinnedSites(data: PublicData, index: number): number[] {
  const rows: number[] = []
  for (let row = data.sites.start[index]; row < data.sites.start[index + 1]; row++) {
    if (!Number.isNaN(data.sites.lng[row])) rows.push(row)
  }
  return rows
}

const siteCenter = (data: PublicData, row: number): [number, number] => [
  data.sites.lng[row],
  data.sites.lat[row],
]

/** How close an opened project is shown (GhostWatch's zoom): street level, with its neighbors around it. */
const PROJECT_ZOOM = 10

const narrow = () => window.innerWidth <= 720
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Opening and closing the project card: camera, record, and the link. */
export function useOpenProject({
  data,
  map,
  mapped,
  linkedProject,
  projectInUrl,
  linkHasView,
  lookup,
  onNotice,
  onFocus,
}: {
  data: PublicData
  map: MapRef | undefined
  mapped: MappedSites
  /** The contract ID in the link the page opened with, if any. */
  linkedProject: string | undefined
  /** The contract ID in the address now: Back and Forward change it, and the card follows. */
  projectInUrl: string | undefined
  linkHasView: boolean
  /** Barangay names and centers, for naming where a site is. */
  lookup: PlaceLookup | null
  onNotice: (message: string) => void
  /** The map went to the place a project is located only by: put it in focus. */
  onFocus?: (focus: PlaceFocus) => void
}) {
  const navigate = useNavigate({ from: '/map' })
  const lookupRef = useRef(lookup)
  useEffect(() => {
    lookupRef.current = lookup
  })
  const [open, setOpen] = useState<OpenProject | null>(null)
  const [returnTo, setReturnTo] = useState<ScreenPoint | null>(null)
  const openRef = useRef(open) // the open card, for close() without re-creating it on every change
  useEffect(() => {
    openRef.current = open
  })
  const latest = useRef(0) // a slow record must not replace a project opened after it
  const urlProject = useRef(projectInUrl) // the project the address names, for show() and close()
  useEffect(() => {
    urlProject.current = projectInUrl
  })

  const screenPoint = useCallback(
    (site: number | null): ScreenPoint | null => {
      if (!map || site === null || mapped.column[site] < 0) return null
      const point = map.project(siteCenter(data, site))
      return { x: point.x, y: point.y }
    },
    [map, mapped, data],
  )

  /** Bring one site to the middle of the screen (above the bottom sheet on phones). */
  const goToSite = useCallback(
    (site: number, camera: 'glide' | 'fly') => {
      if (!map) return
      const move = {
        center: siteCenter(data, site),
        offset: (narrow() ? [0, -window.innerHeight * 0.22] : [0, 0]) as [number, number],
        zoom: Math.max(map.getZoom(), mapZoom(map, PROJECT_ZOOM)),
        pitch: 55,
      }
      if (camera === 'fly') {
        // Out and back in, like flying to a city: it may be anywhere in the country.
        map.flyTo({ ...move, duration: reducedMotion() ? 0 : 2600 })
      } else {
        map.easeTo({ ...move, duration: reducedMotion() ? 0 : 1000 }) // already in view
      }
    },
    [map, data],
  )

  /**
   * Open a project's card. `camera`: "glide" for a column clicked on screen (it's already in
   * view), "fly" when it may be anywhere in the country (search, a shared link), "stay" to keep
   * the view (a link that names one). `site` is the column clicked; without one, the map goes to
   * the project's first site.
   */
  const show = useCallback(
    (
      index: number,
      from: ScreenPoint | null,
      camera: 'glide' | 'fly' | 'stay' = 'glide',
      site: number | null = null,
      /** The caller has just made a step (a change of view): the card joins it. */
      sameStep = false,
    ) => {
      const ticket = ++latest.current
      const pinned = pinnedSites(data, index)
      setOpen({ index, site: site ?? pinned[0] ?? null, from, project: null })
      // The clicked column, or else the first site; the card lists the others.
      if (camera !== 'stay' && map && pinned.length) goToSite(site ?? pinned[0], camera)
      data.project(index).then(
        (project) => {
          if (latest.current !== ticket) return
          setOpen((current) => (current?.index === index ? { ...current, project } : current))
          // Not on the map: go to the most precise place the record names (needs the record).
          if (camera !== 'stay' && map && !pinned.length) {
            const place = offMapPlace(data, lookupRef.current, index, project)
            if (place) {
              const card = narrow()
                ? { top: 90, bottom: window.innerHeight * 0.55, left: 30, right: 30 }
                : { top: 100, bottom: 60, left: 420, right: 80 } // keep clear of the card
              void placeShape(data, place.kind, place.index).then((shape) => {
                if (!shape || latest.current !== ticket) return
                flyToArea(map, shape.bbox, card, FIT_UP_TO[place.kind], () =>
                  onFocus?.({
                    kind: place.kind,
                    index: place.index,
                    ...shape,
                    home: centerOf(map),
                  }),
                )
              })
            }
          }
          // Opening a card is a step of its own, so Back closes it; opened from the address
          // (a shared link, Back, or Forward), the address already names it.
          if (urlProject.current?.toUpperCase() !== project.contract_id.toUpperCase()) {
            void navigate({
              search: (prev) => ({ ...prev, project: project.contract_id }),
              replace: sameStep,
            })
          }
        },
        () => {
          if (latest.current !== ticket) return
          setOpen(null)
          onNotice('This project’s record couldn’t load. Try again in a moment.')
        },
      )
    },
    [map, data, navigate, onNotice, onFocus, goToSite],
  )

  /** Go to one of the open project's sites (from the card's list of sites). */
  const showSite = useCallback(
    (site: number) => {
      setOpen((current) => (current ? { ...current, site } : current))
      goToSite(site, 'fly')
    },
    [goToSite],
  )

  /** Close the card; unless the address already dropped the project (Back), that is a step too. */
  const closeCard = useCallback(
    (inAddress: boolean) => {
      const current = openRef.current
      if (!current) return
      latest.current++
      setReturnTo(screenPoint(current.site)) // shrink back into its column
      setOpen(null)
      if (inAddress)
        void navigate({ search: (prev) => ({ ...prev, project: undefined, reports: undefined }) })
    },
    [navigate, screenPoint],
  )
  const close = useCallback(() => closeCard(true), [closeCard])
  /** Close the card inside a step of the caller's own, which takes it out of the address. */
  const dismiss = useCallback(() => closeCard(false), [closeCard])

  // Back and Forward change the project in the address: the card follows (closes, or opens that
  // project). The first run is the page's own start, which the linked project below handles.
  const addressSeen = useRef(false)
  useEffect(() => {
    if (!addressSeen.current) {
      addressSeen.current = true
      return
    }
    const id = projectInUrl?.toUpperCase()
    if (id === openRef.current?.project?.contract_id.toUpperCase()) return
    if (!id) {
      closeCard(false)
      return
    }
    void data.indexOf(id).then((index) => {
      if (index !== undefined) show(index, null, 'stay')
    })
  }, [projectInUrl, data, show, closeCard])

  // A shared link that names a project opens its card once the data is here.
  const openedLink = useRef(false)
  useEffect(() => {
    if (!linkedProject || openedLink.current || !map) return
    openedLink.current = true
    void data.indexOf(linkedProject).then((index) => {
      if (index === undefined) onNotice('The project in this link isn’t in the current data.')
      else show(index, null, linkHasView ? 'stay' : 'fly')
    })
  }, [linkedProject, linkHasView, map, data, show, onNotice])

  return { open, returnTo, show, showSite, close, dismiss }
}

/** Where the map can show a project that has no pin: the province or region its labels name. */
export interface OffMapPlace {
  kind: 'province' | 'region'
  name: string
  index: number
}

/**
 * For a project with no pin: the province its first component's labels name (ADR 0020), or else
 * the region, or null when its labels name neither (or it has no components).
 */
export function offMapPlace(
  data: PublicData,
  _lookup: PlaceLookup | null,
  index: number,
  project: Project | null,
): OffMapPlace | null {
  if (!project || pinnedSites(data, index).length) return null
  const { start } = data.sites
  if (start[index] === start[index + 1]) return null
  const row = start[index]
  const province = data.sites.province[row]
  if (province !== NO_PROVINCE) {
    return {
      kind: 'province',
      name: provinceName(data.places.provinces[province].name),
      index: province,
    }
  }
  const region = data.sites.region[row]
  if (region === NO_REGION) return null
  return { kind: 'region', name: data.places.regions[region].label, index: region }
}

/**
 * Where one site is: "Brgy. Santo Niño (Pob.), Malolos City, Bulacan", as far as the record
 * knows. `site` is a site row; it defaults to the project's first site.
 */
export function projectPlace(
  data: PublicData,
  lookup: PlaceLookup | null,
  index: number,
  project: Project | null,
  site: number | null = null,
): string {
  const { start } = data.sites
  if (start[index] === start[index + 1]) return 'Location not recorded'
  const row = site ?? start[index]
  const psgc = project?.sites[row - start[index]]?.psgc_barangay
  const barangay = psgc && lookup ? lookup.barangays.find((b) => b.psgc === psgc) : undefined
  return whereText(
    data.places,
    barangay?.name,
    data.sites.municipality[row],
    data.sites.province[row],
    data.sites.region[row],
  )
}

/** A site's place in words, from its barangay's name and its places' positions in the lists. */
export function whereText(
  places: PublicData['places'],
  barangay: string | undefined,
  municipality: number,
  province: number,
  region: number,
): string {
  if (municipality === NO_MUNICIPALITY) {
    // Placed from its labels: only the province (or region) they name.
    if (province !== NO_PROVINCE) return provinceName(places.provinces[province].name)
    return region === NO_REGION ? 'Location not recorded' : places.regions[region].label
  }
  const town = places.municipalities[municipality]
  const within = places.provinces[town.province]
  return [
    barangay && `Brgy. ${barangay}`,
    municipalityName(town.name),
    within && provinceName(within.name),
  ]
    .filter(Boolean)
    .join(', ')
}
