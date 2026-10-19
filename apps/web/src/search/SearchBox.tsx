import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { OffMapBadge } from '../components/OffMap'
import {
  DATA_URL,
  NO_MUNICIPALITY,
  NO_PROVINCE,
  NOT_SCORED,
  type AreaKind,
  type PublicData,
} from '../data'
import type { PlaceLookup } from '../map/places'
import { municipalityName, provinceName } from '../map/places'
import { searchMunicipalities } from '../map/municipalities'
import { DescriptionSearch, type DescriptionResult } from './descriptionSearch'
import { looksLikeId, matchIds, searchBarangays, searchProvinces, searchRegions } from './search'
import styles from './SearchBox.module.css'

const PROJECT_ROWS = 6

/** Result groups, in order: places by level, largest first, then projects. */
const GROUPS = [
  'Regions',
  'Provinces',
  'Cities and municipalities',
  'Barangays',
  'Projects',
] as const

interface Item {
  key: string
  group: (typeof GROUPS)[number]
  label: string
  detail: string
  band?: number | 'none'
  /** A project with no coordinates: badged so it's no surprise the map can't show it. */
  offMap?: boolean
  pick: () => void
}

/**
 * One box for places (regions, provinces, cities and municipalities, barangays), contract IDs,
 * and words in descriptions.
 */
export function SearchBox({
  data,
  lookup,
  onPickPlace,
  onPickProject,
  include,
}: {
  data: PublicData
  lookup: PlaceLookup | null
  /** A place was picked: `index` is into places.regions, provinces, municipalities, or barangays. */
  onPickPlace: (kind: AreaKind, index: number) => void
  onPickProject: (index: number) => void
  /** Set while filters are on: only projects that pass are offered. Places are always offered. */
  include?: (index: number) => boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [active, setActive] = useState(0)
  const [ids, setIds] = useState<readonly string[] | null>(null)
  const [found, setFound] = useState<{ query: string; results: DescriptionResult[] } | null>(null)

  const descriptions = useMemo(
    () => new DescriptionSearch(new URL(`${DATA_URL}/descriptions.txt`, location.href).href),
    [],
  )
  useEffect(() => () => descriptions.dispose(), [descriptions])

  const q = query.trim()

  // Contract IDs (and the IDs shown under description matches) load on the first search.
  useEffect(() => {
    if (q && !ids) void data.ids().then(setIds)
  }, [q, ids, data])

  // Descriptions are searched in the worker, a moment after typing pauses.
  useEffect(() => {
    if (q.length < 2) return
    const timer = setTimeout(() => {
      // Ask for extra, so a filter that hides some still leaves enough to show.
      void descriptions
        .search(q, PROJECT_ROWS * 5)
        .then((results) => setFound({ query: q, results }))
    }, 150)
    return () => clearTimeout(timer)
  }, [q, descriptions])

  const { sites } = data
  /** Where a project result is: its first site's city or municipality (or province), if known. */
  const placeOf = (index: number) => {
    const row = sites.start[index]
    if (row === sites.start[index + 1]) return 'No location'
    const m = sites.municipality[row]
    if (m !== NO_MUNICIPALITY) return municipalityName(data.places.municipalities[m].name)
    const p = sites.province[row]
    return p === NO_PROVINCE ? 'No location' : provinceName(data.places.provinces[p].name)
  }
  const onMap = (index: number) => {
    for (let row = sites.start[index]; row < sites.start[index + 1]; row++) {
      if (!Number.isNaN(sites.lng[row])) return true
    }
    return false
  }
  const bandOf = (index: number) => {
    const band = data.projects.band[index]
    return band === NOT_SCORED ? ('none' as const) : band
  }
  const choose = (pick: () => void) => () => {
    pick()
    setQuery('')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  const items: Item[] = []
  if (q) {
    for (const r of searchRegions(data.places, q)) {
      items.push({
        key: `region-${r.index}`,
        group: 'Regions',
        label: r.name,
        detail: r.where,
        pick: choose(() => onPickPlace('region', r.index)),
      })
    }
    for (const p of searchProvinces(data.places, q)) {
      items.push({
        key: `province-${p.index}`,
        group: 'Provinces',
        label: p.name,
        detail: p.where,
        pick: choose(() => onPickPlace('province', p.index)),
      })
    }
    for (const t of searchMunicipalities(data.places, q, 3)) {
      items.push({
        key: `municipality-${t.index}`,
        group: 'Cities and municipalities',
        label: t.name,
        detail: t.province,
        pick: choose(() => onPickPlace('municipality', t.index)),
      })
    }
    for (const b of lookup ? searchBarangays(data.places, lookup.barangays, q, 3) : []) {
      items.push({
        key: `brgy-${b.index}`,
        group: 'Barangays',
        label: b.name,
        detail: b.where,
        pick: choose(() => onPickPlace('barangay', b.index)),
      })
    }
    const projectRows: number[] = []
    if (ids && looksLikeId(q)) projectRows.push(...matchIds(ids, q))
    const described = found?.query === q ? found.results : []
    for (const r of described) if (!projectRows.includes(r.index)) projectRows.push(r.index)
    const shown = include ? projectRows.filter(include) : projectRows
    for (const index of shown.slice(0, PROJECT_ROWS)) {
      const description = described.find((r) => r.index === index)?.description
      items.push({
        key: `project-${index}`,
        group: 'Projects',
        label: description ?? ids?.[index] ?? '',
        detail: `${ids?.[index] ?? ''} · ${placeOf(index)}`,
        offMap: !onMap(index),
        band: bandOf(index),
        pick: choose(() => onPickProject(index)),
      })
    }
  }

  const searchingProjects = q.length >= 2 && found?.query !== q
  const open = focused && q.length > 0
  const current = items[Math.min(active, items.length - 1)]

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (items.length ? (a + step + items.length) % items.length : 0))
    } else if (event.key === 'Enter' && current) {
      event.preventDefault()
      current.pick()
    } else if (event.key === 'Enter' && looksLikeId(q)) {
      // Typed fast: Enter before the ID list arrived. Wait for it, then open an exact match.
      event.preventDefault()
      void data.ids().then((list) => {
        const [index] = matchIds(list, q, 1)
        if (index !== undefined && list[index] === q.toUpperCase())
          choose(() => onPickProject(index))()
      })
    } else if (event.key === 'Escape') {
      event.stopPropagation() // clear the search, not close an open card
      setQuery('')
      input.current?.blur()
    }
  }

  return (
    <div className={styles.box}>
      <span className={styles.icon} aria-hidden />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-results`}
        aria-activedescendant={open && current ? `${id}-${current.key}` : undefined}
        aria-label="Search places, contract IDs, and projects"
        placeholder={
          window.matchMedia?.('(max-width: 720px)').matches
            ? 'Search' // a phone's box is too narrow for the full hint
            : 'Search a place or a project'
        }
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <div className={styles.results} id={`${id}-results`} role="listbox" aria-label="Results">
          {GROUPS.map((group) => {
            const rows = items.filter((item) => item.group === group)
            if (rows.length === 0) return null
            return (
              <div key={group} role="group" aria-label={group}>
                <p className={styles.heading} aria-hidden>
                  {group}
                </p>
                {rows.map((item) => (
                  <div
                    key={item.key}
                    id={`${id}-${item.key}`}
                    role="option"
                    aria-selected={item === current}
                    className={styles.item}
                    onMouseEnter={() => setActive(items.indexOf(item))}
                    // mousedown, not click: picking must happen before the input loses focus
                    onMouseDown={(event) => {
                      event.preventDefault()
                      item.pick()
                    }}
                  >
                    {item.band !== undefined && (
                      <i className={styles.band} data-band={item.band} aria-hidden />
                    )}
                    <span className={styles.text}>
                      <strong>{item.label}</strong>
                      <span>{item.detail}</span>
                      {item.offMap && <OffMapBadge />}
                    </span>
                  </div>
                ))}
              </div>
            )
          })}
          {searchingProjects && <p className={styles.note}>Searching projects…</p>}
          {!searchingProjects && items.length === 0 && (
            <p className={styles.note}>No places or projects match “{q}”.</p>
          )}
        </div>
      )}
    </div>
  )
}
