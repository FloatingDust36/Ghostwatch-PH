import { beforeAll, describe, expect, it } from 'vitest'
import type { Barangay, Outline, PublicData } from '../data'
import { hasRealData, realData, realProject } from '../test/realData'
import { focusArea, focusPlaceName, inFocus, keepsColor, leftFocus, type PlaceFocus } from './focus'

let data: PublicData
let barangays: readonly Barangay[]
let malolos: number
let outline: Outline
beforeAll(async () => {
  if (!hasRealData) return
  data = await realData()
  barangays = await data.barangays()
  malolos = data.places.municipalities.findIndex((m) => m.name === 'City of Malolos')
  outline = (await data.outline('municipality', malolos))!
})

const center = (name: string, municipality: string) => {
  const b = barangays.find(
    (x) => x.name === name && data.places.municipalities[x.municipality].name === municipality,
  )!
  return b.center
}

describe.skipIf(!hasRealData)('leftFocus, on the City of Malolos', () => {
  const focus = (kind: PlaceFocus['kind'], home?: [number, number]): PlaceFocus => ({
    kind,
    index: malolos,
    outline,
    bbox: outline.bbox,
    home: home ?? center('Santo Niño', 'City of Malolos'),
  })
  const view = ([longitude, latitude]: [number, number], zoom = 7) => ({
    longitude,
    latitude,
    zoom,
  })

  it('keeps the focus while the center stays inside the city', () => {
    expect(leftFocus(focus('municipality'), view(center('Atlag', 'City of Malolos')))).toBe(false)
    expect(leftFocus(focus('municipality'), view(center('Cofradia', 'City of Malolos')))).toBe(
      false,
    )
  })

  it('lets go once the center is outside the border, even inside its box', () => {
    // Pitpitan, in the municipality of Bulacan, lies inside Malolos's box but outside its border.
    const pitpitan = center('Pitpitan', 'Bulacan')
    const [west, south, east, north] = outline.bbox
    expect(
      west < pitpitan[0] && pitpitan[0] < east && south < pitpitan[1] && pitpitan[1] < north,
    ).toBe(true)
    expect(leftFocus(focus('municipality'), view(pitpitan))).toBe(true)
  })

  it('holds where the fit put the center, even just outside the border, until it moves', () => {
    const pitpitan = center('Pitpitan', 'Bulacan')
    const fittedOutside = focus('municipality', pitpitan)
    expect(leftFocus(fittedOutside, view(pitpitan))).toBe(false)
    expect(leftFocus(fittedOutside, view([pitpitan[0] + 0.001, pitpitan[1]]))).toBe(true)
  })

  it('falls back to the box when there is no border', () => {
    const boxOnly = { ...focus('municipality'), outline: null }
    expect(leftFocus(boxOnly, view(center('Pitpitan', 'Bulacan')))).toBe(false) // inside the box
    expect(leftFocus(boxOnly, view(center('Poblacion', 'Paombong')))).toBe(false)
    const [, , east] = outline.bbox
    expect(leftFocus(boxOnly, view([east + 0.05, outline.bbox[1] + 0.01]))).toBe(true)
  })

  it('lets go once the view zooms out past the level above the place', () => {
    const at = (zoom: number) => view(center('Santo Niño', 'City of Malolos'), zoom)
    expect(leftFocus(focus('barangay'), at(5))).toBe(false) // city level: still near
    expect(leftFocus(focus('barangay'), at(4.9))).toBe(true) // province level
    expect(leftFocus(focus('municipality'), at(3))).toBe(false)
    expect(leftFocus(focus('municipality'), at(2.9))).toBe(true)
    expect(leftFocus(focus('province'), at(1))).toBe(false)
    expect(leftFocus(focus('province'), at(0.9))).toBe(true)
    expect(leftFocus(focus('region'), at(0))).toBe(false) // a region stays until you pan away
  })
})

describe.skipIf(!hasRealData)('inFocus, on 24MC0100’s sites', () => {
  it('compares the site against the place at its level', async () => {
    const { index } = await realProject('24MC0100')
    const row = data.sites.start[index] // in Cotabato, labelled Cotabato
    const province = (name: string) => data.places.provinces.findIndex((p) => p.name === name)
    expect(inFocus(data.sites, row, { kind: 'province', index: province('Cotabato') })).toBe(true)
    expect(inFocus(data.sites, row, { kind: 'province', index: province('Capiz') })).toBe(false)
    for (const kind of ['region', 'province', 'municipality', 'barangay'] as const) {
      expect(inFocus(data.sites, row, { kind, index: data.sites[kind][row] })).toBe(true)
    }
    expect(inFocus(data.sites, row, null)).toBe(true)
  })
})

describe.skipIf(!hasRealData)('keepsColor, on 24MC0100’s 12 sites', () => {
  it('keeps the open project at full color outside the place in focus', async () => {
    const { index } = await realProject('24MC0100')
    const first = data.sites.start[index]
    const rows = Array.from({ length: 12 }, (_, k) => first + k)
    const focus = { kind: 'barangay' as const, index: data.sites.barangay[first] }
    const outside = rows.filter((row) => !inFocus(data.sites, row, focus))
    expect(outside.length).toBeGreaterThan(0) // its sites span several barangays
    for (const row of outside) {
      expect(keepsColor(data.sites, row, focus)).toBe(false)
      expect(keepsColor(data.sites, row, focus, index)).toBe(true)
    }
  })
})

describe.skipIf(!hasRealData)('naming the place in focus', () => {
  it('names it whatever the zoom, with what it is in', () => {
    const santoNino = barangays.findIndex(
      (b) => b.name === 'Santo Niño' && b.municipality === malolos,
    )
    expect(focusPlaceName(data.places, barangays, { kind: 'barangay', index: santoNino })).toEqual({
      primary: 'Brgy. Santo Niño',
      secondary: 'Malolos City, Bulacan',
      onLand: true,
    })
    const bulacan = data.places.municipalities[malolos].province
    expect(
      focusPlaceName(data.places, barangays, { kind: 'province', index: bulacan }).primary,
    ).toBe('Bulacan')
    expect(focusPlaceName(data.places, barangays, { kind: 'region', index: 4 }).primary).toBe(
      'Central Luzon (Region III)',
    )
  })

  it('gives the summary the same place', () => {
    const santoNino = barangays.findIndex(
      (b) => b.name === 'Santo Niño' && b.municipality === malolos,
    )
    expect(focusArea(data.places, barangays, { kind: 'barangay', index: santoNino })).toEqual({
      kind: 'barangay',
      index: santoNino,
      municipality: malolos,
      name: 'Brgy. Santo Niño',
    })
    expect(focusArea(data.places, barangays, { kind: 'municipality', index: malolos }).name).toBe(
      'Malolos City',
    )
  })
})
