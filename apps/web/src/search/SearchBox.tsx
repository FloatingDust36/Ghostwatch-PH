import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { OffMapBadge } from '../components/OffMap'
import { DATA_URL, NO_MUNICIPALITY, NOT_SCORED, type PublicData } from '../data'
import type { PlaceLookup } from '../map/places'
import { townName } from '../map/places'
import { searchTowns } from '../map/towns'
import { DescriptionSearch, type DescriptionResult } from './descriptionSearch'
import { looksLikeId, matchIds, searchBarangays } from './search'
import styles from './SearchBox.module.css'

interface Item {
  key: string
  group: 'Places' | 'Projects'
  label: string
  detail: string
  band?: number | 'none'
  /** A project with no coordinates: badged so it's no surprise the map can't show it. */
  offMap?: boolean
  pick: () => void
}

/** One box for towns, barangays, contract IDs, and words in project descriptions. */
export function SearchBox({
  data,
  lookup,
  onPickTown,
  onPickBarangay,
  onPickProject,
}: {
  data: PublicData
  lookup: PlaceLookup | null
  onPickTown: (index: number) => void
  onPickBarangay: (index: number) => void
  onPickProject: (index: number) => void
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
      void descriptions.search(q).then((results) => setFound({ query: q, results }))
    }, 150)
    return () => clearTimeout(timer)
  }, [q, descriptions])

  const town = (index: number) => {
    const m = data.points.municipality[index]
    return m === NO_MUNICIPALITY ? 'No location' : townName(data.places.municipalities[m].name)
  }
  const bandOf = (index: number) => {
    const band = data.points.band[index]
    return band === NOT_SCORED ? ('none' as const) : band
  }
  const choose = (pick: () => void) => () => {
    pick()
    setQuery('')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }

  const items: Item[] = []
  if (q) {
    for (const t of searchTowns(data.places, q, 3)) {
      items.push({
        key: `town-${t.index}`,
        group: 'Places',
        label: t.name,
        detail: t.province,
        pick: choose(() => onPickTown(t.index)),
      })
    }
    for (const b of lookup ? searchBarangays(data.places, lookup.barangays, q, 3) : []) {
      items.push({
        key: `brgy-${b.index}`,
        group: 'Places',
        label: b.name,
        detail: b.where,
        pick: choose(() => onPickBarangay(b.index)),
      })
    }
    const projectRows: number[] = []
    if (ids && looksLikeId(q)) projectRows.push(...matchIds(ids, q))
    const described = found?.query === q ? found.results : []
    for (const r of described) if (!projectRows.includes(r.index)) projectRows.push(r.index)
    for (const index of projectRows.slice(0, 6)) {
      const description = described.find((r) => r.index === index)?.description
      items.push({
        key: `project-${index}`,
        group: 'Projects',
        label: description ?? ids?.[index] ?? '',
        detail: `${ids?.[index] ?? ''} · ${town(index)}`,
        offMap: Number.isNaN(data.points.lng[index]),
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
            : 'Search a town, barangay, or project'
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
          {(['Places', 'Projects'] as const).map((group) => {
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
