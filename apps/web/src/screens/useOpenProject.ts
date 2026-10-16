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

const narrow = () => window.innerWidth <= 720
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Opening and closing the project card: camera, record, and the link. */
export function useOpenProject({
  data,
  map,
  mapped,
  linkedProject,
  linkHasView,
  onNotice,
}: {
  data: PublicData
  map: MapRef | undefined
  mapped: MappedPoints
  /** The contract ID in the link the page opened with, if any. */
  linkedProject: string | undefined
  linkHasView: boolean
  onNotice: (message: string) => void
}) {
  const navigate = useNavigate({ from: '/' })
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

  const show = useCallback(
    (index: number, from: ScreenPoint | null, moveCamera = true) => {
      const ticket = ++latest.current
      setOpen({ index, from, project: null })
      if (moveCamera && map && mapped.column[index] >= 0) {
        // Bring the project into view beside the card, not under it.
        map.easeTo({
          center: [data.points.lng[index], data.points.lat[index]],
          zoom: Math.max(map.getZoom(), 12),
          offset: narrow() ? [0, -window.innerHeight * 0.22] : [190, 0],
          duration: reducedMotion() ? 0 : 900,
        })
      }
      data.project(index).then(
        (project) => {
          if (latest.current !== ticket) return
          setOpen((current) => (current?.index === index ? { ...current, project } : current))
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
      else show(index, null, !linkHasView)
    })
  }, [linkedProject, linkHasView, map, data, show, onNotice])

  return { open, returnTo, show, close }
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
