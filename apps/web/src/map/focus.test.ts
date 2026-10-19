import { describe, expect, it } from 'vitest'
import type { Barangay, Places, Sites } from '../data'
import { focusArea, focusPlaceName, inFocus, leftFocus, type PlaceFocus } from './focus'

const box = [0, 0, 0, 0] as [number, number, number, number]
const places: Places = {
  regions: [{ name: 'Region III', label: 'Central Luzon (Region III)', center: [0, 0], bbox: box }],
  provinces: [{ name: 'Bulacan', region: 0, psgc: '0301400000', center: [0, 0], bbox: box }],
  municipalities: [
    {
      name: 'City of Malolos (Capital)',
      province: 0,
      psgc: '0301410000',
      center: [0, 0],
      bbox: box,
    },
  ],
}
const barangays: Barangay[] = [
  { name: 'Santo Niño', municipality: 0, psgc: '0301410001', center: [120.81, 14.84] },
]

describe('leftFocus', () => {
  // An L-shaped place: the top-right quarter of its box is not in it (like Lambusan's empty corner).
  const outline = {
    bbox: [0, 0, 2, 2] as [number, number, number, number],
    polygons: [
      [
        [
          [0, 0],
          [2, 0],
          [2, 1],
          [1, 1],
          [1, 2],
          [0, 2],
          [0, 0],
        ] as [number, number][],
      ],
    ],
  }
  const focus = (kind: PlaceFocus['kind'], home: [number, number] = [0.5, 0.5]): PlaceFocus => ({
    kind,
    index: 0,
    outline,
    bbox: outline.bbox,
    home,
  })
  const view = (longitude: number, latitude: number, zoom = 7) => ({ longitude, latitude, zoom })

  it('keeps the focus while the center stays inside the place', () => {
    expect(leftFocus(focus('municipality'), view(0.5, 1.5))).toBe(false)
    expect(leftFocus(focus('municipality'), view(1.5, 0.5))).toBe(false)
  })
  it('lets go once the center is outside the border, even inside its box', () => {
    expect(leftFocus(focus('municipality'), view(1.5, 1.5))).toBe(true) // the empty corner
    expect(leftFocus(focus('municipality'), view(3, 0.5))).toBe(true)
  })
  it('holds where the fit put the center, even just outside the border, until it moves', () => {
    const fittedOutside = focus('municipality', [1.5, 1.5])
    expect(leftFocus(fittedOutside, view(1.5, 1.5))).toBe(false)
    expect(leftFocus(fittedOutside, view(1.6, 1.5))).toBe(true)
  })
  it('falls back to the box when there is no border', () => {
    const boxOnly = { ...focus('municipality'), outline: null }
    expect(leftFocus(boxOnly, view(1.5, 1.5))).toBe(false)
    expect(leftFocus(boxOnly, view(3, 0.5))).toBe(true)
  })
  it('lets go once the view zooms out past the level above the place', () => {
    const at = (zoom: number) => view(0.5, 0.5, zoom)
    expect(leftFocus(focus('barangay'), at(5))).toBe(false) // city level: still near
    expect(leftFocus(focus('barangay'), at(4.9))).toBe(true) // province level
    expect(leftFocus(focus('municipality'), at(3))).toBe(false)
    expect(leftFocus(focus('municipality'), at(2.9))).toBe(true)
    expect(leftFocus(focus('province'), at(1))).toBe(false)
    expect(leftFocus(focus('province'), at(0.9))).toBe(true)
    expect(leftFocus(focus('region'), at(0))).toBe(false) // a region stays until you pan away
  })
})

describe('inFocus', () => {
  const sites = {
    region: Uint8Array.of(0, 1),
    province: Uint8Array.of(0, 1),
    municipality: Uint16Array.of(0, 1),
    barangay: Uint16Array.of(0, 1),
  } as unknown as Sites
  it('compares the site against the place at its level', () => {
    for (const kind of ['region', 'province', 'municipality', 'barangay'] as const) {
      expect(inFocus(sites, 0, { kind, index: 0 })).toBe(true)
      expect(inFocus(sites, 1, { kind, index: 0 })).toBe(false)
    }
    expect(inFocus(sites, 1, null)).toBe(true)
  })
})

describe('naming the place in focus', () => {
  it('names it whatever the zoom, with what it is in', () => {
    expect(focusPlaceName(places, barangays, { kind: 'barangay', index: 0 })).toEqual({
      primary: 'Brgy. Santo Niño',
      secondary: 'Malolos City, Bulacan',
      onLand: true,
    })
    expect(focusPlaceName(places, barangays, { kind: 'province', index: 0 }).primary).toBe(
      'Bulacan',
    )
    expect(focusPlaceName(places, barangays, { kind: 'region', index: 0 }).primary).toBe(
      'Central Luzon (Region III)',
    )
  })
  it('gives the summary the same place', () => {
    expect(focusArea(places, barangays, { kind: 'barangay', index: 0 })).toEqual({
      kind: 'barangay',
      index: 0,
      municipality: 0,
      name: 'Brgy. Santo Niño',
    })
    expect(focusArea(places, barangays, { kind: 'municipality', index: 0 }).name).toBe(
      'Malolos City',
    )
  })
})
