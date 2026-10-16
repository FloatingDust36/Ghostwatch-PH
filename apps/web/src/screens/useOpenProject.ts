import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MapRef } from 'react-map-gl/maplibre'
import { NO_MUNICIPALITY, type Project, type PublicData } from '../data'
import type { MappedPoints } from '../map/layers'
import { provinceName, townName, type PlaceLookup } from '../map/places'
import type { ScreenPoint } from './ProjectCard'

export interface OpenProject {
  index: number
  /** Where on screen it was clicked; null when opened from a link. */
  from: ScreenPoint | null
  /** The full record, or null while it loads. */
  project: Project | null
}

/** How close an opened project is shown: street level, with its neighbors around it. */
const PROJECT_ZOOM = 15

const narrow = () => window.innerWidth <= 720
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Opening and closing the project card: camera, record, and the link. */
export function useOpenProject({
  data,
  map,
  mapped,
  linkedProject,
  linkHasView,
  lookup,
  onNotice,
}: {
  data: PublicData
  map: MapRef | undefined
  mapped: MappedPoints
  /** The contract ID in the link the page opened with, if any. */
  linkedProject: string | undefined
  linkHasView: boolean
  /** Barangay names and centers, for projects located only by the barangay their text names. */
  lookup: PlaceLookup | null
  onNotice: (message: string) => void
}) {
  const navigate = useNavigate({ from: '/' })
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

  const screenPoint = useCallback(
    (index: number): ScreenPoint | null => {
      if (!map || mapped.column[index] < 0) return null
      const point = map.project([data.points.lng[index], data.points.lat[index]])
      return { x: point.x, y: point.y }
    },
    [map, mapped, data],
  )

  /**
   * Open a project's card. `camera`: "glide" for a column clicked on screen (it's already in
   * view), "fly" when it may be anywhere in the country (search, a shared link), "stay" to keep
   * the view (a link that names one).
   */
  const show = useCallback(
    (index: number, from: ScreenPoint | null, camera: 'glide' | 'fly' | 'stay' = 'glide') => {
      const ticket = ++latest.current
      setOpen({ index, from, project: null })
      if (camera !== 'stay' && map && mapped.column[index] >= 0) {
        // The project goes to the center of the screen, close enough to see it among its
        // neighbors. On phones the card is a bottom sheet, so "center" means the visible part
        // above it.
        const move = {
          center: [data.points.lng[index], data.points.lat[index]] as [number, number],
          offset: (narrow() ? [0, -window.innerHeight * 0.22] : [0, 0]) as [number, number],
          zoom: Math.max(map.getZoom(), PROJECT_ZOOM),
          pitch: 55,
        }
        if (camera === 'fly') {
          // Out and back in, like flying to a town: it may be anywhere in the country.
          map.flyTo({ ...move, duration: reducedMotion() ? 0 : 2600 })
        } else {
          map.easeTo({ ...move, duration: reducedMotion() ? 0 : 1000 }) // already in view
        }
      }
      data.project(index).then(
        (project) => {
          if (latest.current !== ticket) return
          setOpen((current) => (current?.index === index ? { ...current, project } : current))
          // No coordinates: go to the most precise place the record names (needs the record).
          if (camera !== 'stay' && map && mapped.column[index] < 0) {
            const place = offMapPlace(data, lookupRef.current, index, project)
            const duration = reducedMotion() ? 0 : 2600
            if (place?.kind === 'barangay') {
              map.flyTo({
                center: place.center,
                offset: narrow() ? [0, -window.innerHeight * 0.22] : [0, 0],
                zoom: 14.5,
                pitch: 55,
                duration,
              })
            } else if (place?.kind === 'town') {
              const card = narrow()
                ? { top: 90, bottom: window.innerHeight * 0.55, left: 30, right: 30 }
                : { top: 100, bottom: 60, left: 420, right: 80 } // keep clear of the card
              map.fitBounds(place.bbox, { padding: card, pitch: 55, maxZoom: 13.5, duration })
            }
          }
          void navigate({
            search: (prev) => ({ ...prev, project: project.contract_id }),
            replace: true,
          })
        },
        () => {
          if (latest.current !== ticket) return
          setOpen(null)
          onNotice('This project’s record couldn’t load. Try again in a moment.')
        },
      )
    },
    [map, mapped, data, navigate, onNotice],
  )

  const close = useCallback(() => {
    const current = openRef.current
    if (!current) return
    latest.current++
    setReturnTo(screenPoint(current.index)) // shrink back into its column
    setOpen(null)
    void navigate({ search: (prev) => ({ ...prev, project: undefined }), replace: true })
  }, [navigate, screenPoint])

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

  return { open, returnTo, show, close }
}

/** Where the map can show a project that has no coordinates: the most precise place it names. */
export type OffMapPlace =
  | { kind: 'barangay'; name: string; center: [number, number] }
  | { kind: 'town'; name: string; bbox: [number, number, number, number] }

/**
 * For a project without coordinates: the barangay its record names (from its description), or
 * failing that its town, or null when the record names neither.
 */
export function offMapPlace(
  data: PublicData,
  lookup: PlaceLookup | null,
  index: number,
  project: Project | null,
): OffMapPlace | null {
  if (!project || project.latitude !== null) return null
  const barangay =
    project.psgc_barangay && lookup
      ? lookup.barangays.find((b) => b.psgc === project.psgc_barangay)
      : undefined
  if (barangay) return { kind: 'barangay', name: `Brgy. ${barangay.name}`, center: barangay.center }
  const municipality = data.points.municipality[index]
  if (municipality === NO_MUNICIPALITY) return null
  const town = data.places.municipalities[municipality]
  return { kind: 'town', name: townName(town.name), bbox: town.bbox }
}

/** "Brgy. Santo Niño (Pob.), Malolos City, Bulacan", as far as the record knows. */
export function projectPlace(
  data: PublicData,
  lookup: PlaceLookup | null,
  index: number,
  project: Project | null,
): string {
  const municipality = data.points.municipality[index]
  if (municipality === NO_MUNICIPALITY) {
    return project?.location_method === 'none' || !project
      ? 'Location not recorded'
      : project.region
  }
  const town = data.places.municipalities[municipality]
  const province = data.places.provinces[town.province]
  const barangay =
    project?.psgc_barangay && lookup
      ? lookup.barangays.find((b) => b.psgc === project.psgc_barangay)
      : undefined
  return [
    barangay && `Brgy. ${barangay.name}`,
    townName(town.name),
    province && provinceName(province.name),
  ]
    .filter(Boolean)
    .join(', ')
}
