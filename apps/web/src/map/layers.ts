import { HexagonLayer } from '@deck.gl/aggregation-layers'
import { ColumnLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { type Lines, type Outline, type Projects, type Sites } from '../data'
import type { MapColors } from './colors'
import { inFocus, keepsColor, type Focus } from './focus'
import type { BorderChunk } from './levelBorders'
import type { Level } from './levels'
import type { PlaceLabel } from './placeLabels'
import { COLUMNS_FROM_ZOOM, columnRadiusMeters, hexRadiusMeters, PHILIPPINES } from './view'
import { redFlagKinds } from '../format/redFlags'

/** The sites on the map, as rows of the sites table; each column is one site. */
export interface MappedSites {
  index: Uint32Array
  /** The reverse: a site row's position in `index` (its column), or -1 if it isn't drawn. */
  column: Int32Array
  sites: Sites
  projects: Projects
  /** How many distinct projects have a site drawn. */
  projectCount: number
  /** The national average of kinds of red flag per project: what a hex is compared against. */
  average: number
}

/**
 * The sites to draw: those with a map point that pass `include` (the active filters, one flag
 * per site). The average counts each project once, over the same set, so hex colors compare like
 * with like.
 */
export function mappedSites(sites: Sites, projects: Projects, include?: Uint8Array): MappedSites {
  const index = new Uint32Array(sites.count)
  const column = new Int32Array(sites.count).fill(-1)
  const counted = new Uint8Array(projects.count)
  let n = 0
  let projectCount = 0
  let total = 0
  for (let row = 0; row < sites.count; row++) {
    if (Number.isNaN(sites.lng[row]) || Number.isNaN(sites.lat[row])) continue
    if (include && !include[row]) continue
    column[row] = n
    index[n++] = row
    const project = sites.project[row]
    if (!counted[project]) {
      counted[project] = 1
      projectCount++
      total += redFlagKinds(projects.redFlags[project])
    }
  }
  return {
    index: index.slice(0, n),
    column,
    sites,
    projects,
    projectCount,
    average: projectCount ? total / projectCount : 0,
  }
}

/** The distinct projects among some sites (a hex counts a project with three sites there once). */
export function distinctProjects(rows: ArrayLike<number>, project: Uint32Array): number[] {
  if (rows.length === 1) return [project[rows[0]]]
  const seen = new Set<number>()
  for (let k = 0; k < rows.length; k++) seen.add(project[rows[k]])
  return [...seen]
}

/** Meters a column rises per kind of red flag (ADR 0025; tuned on the real map). */
export const METERS_PER_KIND = 300

/** Column height in meters: a floor so every project shows, then one step per kind of red flag. */
export function columnHeight(kinds: number): number {
  return 30 + kinds * METERS_PER_KIND
}

/**
 * Pseudo-projects at the national average added to every hex, so small samples stay calm: five
 * projects with one kind of red flag among them stay near the average, 300 with 150 kinds do not.
 */
export const SMOOTHING = 100

/**
 * A hex's color value: its kinds of red flag per project, pulled toward the national average by
 * SMOOTHING so a hex with only a few projects stays near the average.
 */
export function hexPerProject(
  projects: ArrayLike<number>,
  redFlags: Uint32Array,
  average: number,
): number {
  let kinds = 0
  for (let k = 0; k < projects.length; k++) kinds += redFlagKinds(redFlags[projects[k]])
  return (kinds + SMOOTHING * average) / (projects.length + SMOOTHING)
}

/** A hex's height value: the kinds of red flag of all its projects, added up, square-rooted so
 * the densest cities don't flatten the rest of the country. */
export function hexHeight(projects: ArrayLike<number>, redFlags: Uint32Array): number {
  let kinds = 0
  for (let k = 0; k < projects.length; k++) kinds += redFlagKinds(redFlags[projects[k]])
  return Math.sqrt(kinds)
}

interface LayerOptions {
  mapped: MappedSites
  zoom: number
  colors: MapColors
  theme: string
  /** The open project's site (a site row), kept highlighted while its card is open. */
  selected?: number | null
  /** The column under the pointer (into mapped.index): highlighted, card open or not. */
  hovered?: number | null
  /** The place in focus: columns and hex-bins elsewhere fade back. */
  focus?: Focus | null
  /** The place in focus's border, drawn clearly. */
  focusOutline?: Outline | null
  /** The outlines of the zoom's level to draw now (levelBorders.ts). */
  borders?: BorderChunk[]
  /** The map's center: zoomed in, only the sites around it are grouped into hex-bins. */
  center?: [number, number]
  /** The names of the places of the level the map is on (placeLabels.ts). */
  labels?: PlaceLabel[]
  /** That level: bigger places get bigger names. */
  labelLevel?: Level
  /** Set while crossing between hex-bins and single columns. */
  handoff?: Handoff | null
  /** The sites of projects with published citizen reports, each marked with how many. */
  reportMarks?: ReportMark[]
}

/** A site of a project with published citizen reports, and how many that project has. */
export interface ReportMark {
  row: number
  count: number
}

/** The layers that draw the report marks; a click on either opens that project's reports. */
export const REPORT_MARK_LAYERS = ['report-marks', 'report-mark-counts']

/**
 * A hex-bin rises this share of its radius for each step of its height value (hexHeight), the
 * same wherever the map is. With 500 m hex-bins, one kind of red flag is 250 m, about a single
 * column's height for it (30 m + METERS_PER_KIND). A first value, tuned on the real map.
 */
export const HEX_RISE_PER_RADIUS = 0.5

/** The height values deck.gl maps linearly to meters: well past the tallest (17 in snapshot v2). */
const HEX_HEIGHT_VALUES = 1000

/**
 * deck.gl's hex-bins, with the grid laid from the whole country's box rather than from the data
 * given. deck.gl starts its grid from the middle of the data, so grouping only the sites near the
 * center would shift every hex-bin as the map moves; anchored to the country, a hex-bin covers the
 * same ground, with the same projects, color, and height, wherever the map is.
 */
export class CountryHexagonLayer<D> extends HexagonLayer<D> {
  static layerName = 'CountryHexagonLayer'
  getBounds(): [number[], number[]] {
    const [west, south, east, north] = PHILIPPINES
    return [
      [west, south],
      [east, north],
    ]
  }
}

/** From this zoom (the province level), hex-bins group only the sites around the map's center. */
export const HEX_NEAR_FROM_ZOOM = 3

/**
 * How far from the center (degrees, each way) sites are grouped at a zoom: well past the screen's
 * edge, even toward a tilted view's horizon. Grouping all 214,000 sites into 1 km bins takes
 * seconds, which would freeze the map as it zooms.
 */
export const hexReach = (zoom: number) => 30 / 2 ** zoom

/** sitesNear, the same array while the center and reach are the same. */
const nearCenter = lastResult(
  (index: Uint32Array, sites: Sites, lng: number, lat: number, reach: number) =>
    sitesNear(index, sites, [lng, lat], reach),
)

/** The sites (rows of `index`) within `reach` degrees of a center. */
export function sitesNear(
  index: Uint32Array,
  sites: Sites,
  [lng, lat]: [number, number],
  reach: number,
): Uint32Array {
  const near: number[] = []
  for (const row of index) {
    if (Math.abs(sites.lng[row] - lng) <= reach && Math.abs(sites.lat[row] - lat) <= reach)
      near.push(row)
  }
  return Uint32Array.from(near)
}

/**
 * Remembers its last result, and gives it again while called with the same arguments. deck.gl
 * groups every site into hex-bins again whenever their data or value functions are new, which
 * takes about a second for the whole country; the layers are rebuilt on every move.
 */
function lastResult<A extends unknown[], R>(compute: (...args: A) => R): (...args: A) => R {
  let last: { args: A; result: R } | null = null
  return (...args) => {
    if (last && args.every((arg, i) => arg === last!.args[i])) return last.result
    last = { args, result: compute(...args) }
    return last.result
  }
}

/** A hex-bin's color and height values, the same functions while the data is the same. */
const hexValues = lastResult((sites: Sites, projects: Projects, average: number) => {
  const projectsIn = (rows: number[]) => distinctProjects(rows, sites.project)
  return {
    getColorValue: (rows: number[]) => hexPerProject(projectsIn(rows), projects.redFlags, average),
    getElevationValue: (rows: number[]) => hexHeight(projectsIn(rows), projects.redFlags),
  }
})

/** The sites inside the place in focus and the rest, the same arrays while nothing changes. */
const splitByFocus = lastResult((index: Uint32Array, sites: Sites, focus: Focus) => {
  const inside: number[] = []
  const outside: number[] = []
  for (const row of index) (inFocus(sites, row, focus) ? inside : outside).push(row)
  return [
    { id: 'project-hexes', rows: Uint32Array.from(inside), opacity: 1 },
    { id: 'project-hexes-outside', rows: Uint32Array.from(outside), opacity: FADED_OUTSIDE_FOCUS },
  ]
})

/** Everything deck.gl draws: the projects, then the borders over them. */
export function projectLayers(options: LayerOptions) {
  return [
    ...siteLayers(options),
    ...borderLayers(options),
    ...labelLayers(options),
    ...reportMarkLayers(options),
    ...WARM_UP,
  ]
}

function onePerProject(marks: ReportMark[], project: Uint32Array): ReportMark[] {
  const seen = new Set<number>()
  return marks.filter((mark) => {
    const p = project[mark.row]
    if (seen.has(p)) return false
    seen.add(p)
    return true
  })
}

/**
 * Published citizen reports, marked where they are: a small disc with the project's count of
 * reports, on top of each of its columns (on the ground among hex-bins), drawn over everything so
 * a tall column in front never hides one.
 */
function reportMarkLayers({ reportMarks: all = [], mapped, zoom, colors, handoff }: LayerOptions) {
  if (all.length === 0) return []
  const { sites, projects } = mapped
  const onColumns = zoom >= COLUMNS_FROM_ZOOM && !handoff
  // Among hex-bins, one mark per project (at its first site), not a pile of them where its sites
  // are close together; on single columns, one on each of its columns.
  const reportMarks = onColumns ? all : onePerProject(all, sites.project)
  const position = (mark: ReportMark): [number, number, number] => [
    sites.lng[mark.row],
    sites.lat[mark.row],
    onColumns ? columnHeight(redFlagKinds(projects.redFlags[sites.project[mark.row]])) : 0,
  ]
  const parameters = { depthCompare: 'always', depthWriteEnabled: false } as const
  return [
    new ScatterplotLayer<ReportMark>({
      id: 'report-marks',
      data: reportMarks,
      getPosition: position,
      getRadius: 12,
      radiusUnits: 'pixels',
      billboard: true,
      stroked: true,
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
      getFillColor: colors.markFill,
      getLineColor: colors.markInk,
      pickable: true,
      parameters,
      updateTriggers: { getPosition: onColumns, getFillColor: colors, getLineColor: colors },
    }),
    new TextLayer<ReportMark>({
      id: 'report-mark-counts',
      data: reportMarks,
      getPosition: position,
      getText: (mark) => (mark.count > 99 ? '99+' : String(mark.count)),
      getSize: 13,
      sizeUnits: 'pixels',
      fontFamily: '"Nunito Variable", Nunito, system-ui, sans-serif',
      fontWeight: 800,
      characterSet: '0123456789+',
      getColor: colors.markInk,
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      billboard: true,
      pickable: true,
      parameters,
      updateTriggers: { getPosition: onColumns, getColor: colors },
    }),
  ]
}

/** Name sizes by level, in pixels: regions largest, barangays smallest. */
export const LABEL_SIZE: Record<Level, number> = {
  country: 16,
  region: 16,
  province: 15,
  municipality: 14,
  barangay: 13,
}

/**
 * The places' names (ADR 0040), above everything else, in the site's own font with a halo of the
 * map's surface, so they read over columns and hex-bins alike. The labels given are already the
 * ones that fit (placeLabels.ts declutter), each drawn at the same readable size.
 */
function labelLayers({ labels = [], labelLevel = 'country', colors }: LayerOptions) {
  if (labels.length === 0) return []
  return [
    new TextLayer<PlaceLabel>({
      id: 'place-labels',
      data: labels,
      getText: (label) => label.name,
      getPosition: (label) => label.position,
      // Far toward a tilted horizon a name is drawn larger, by as much as the tilt shrinks it.
      getSize: (label) => LABEL_SIZE[labelLevel] / (label.scale ?? 1),
      sizeUnits: 'pixels',
      fontFamily: '"Nunito Variable", Nunito, system-ui, sans-serif',
      fontWeight: 800,
      characterSet: 'auto',
      fontSettings: { sdf: true, fontSize: 64, buffer: 8, radius: 16 },
      outlineWidth: 5,
      outlineColor: colors.labelHalo,
      getColor: colors.labelText,
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      billboard: true,
      parameters: { depthCompare: 'always', depthWriteEnabled: false },
      updateTriggers: { getColor: colors.labelText },
    }),
  ]
}

/**
 * Copies of the layer types the map may need later, drawing one invisible thing each (no size, no
 * color), so their shaders are compiled while the map loads: shaders compile when a layer first
 * draws, and compiling one takes up to a couple of seconds on some machines. The first time it
 * happened mid-zoom (single columns, border lines), the map froze.
 */
const NOWHERE: [number, number] = [121.75, 12.99]
const WARM_UP = [
  new ColumnLayer<[number, number]>({
    id: 'warm-up-columns',
    data: [NOWHERE],
    getPosition: (position) => position,
    getFillColor: [0, 0, 0, 0],
    getElevation: 0,
    radius: 0,
    diskResolution: 6,
    extruded: true,
    material: { ambient: 0.55, diffuse: 0.6, shininess: 24 },
  }),
  new PathLayer<[number, number][]>({
    id: 'warm-up-paths',
    data: [[NOWHERE, NOWHERE]],
    getPath: (path) => path,
    getColor: [0, 0, 0, 0],
    getWidth: 0,
  }),
]

/**
 * The outlines of the zoom's level (coast included) and of the place in focus. On deck.gl's canvas, not the
 * basemap's, so the hex-bins (which cover the land) don't hide them: drawn over the hex-bins, and
 * on the ground among single columns (a column in front of a line hides it, as in 3D).
 */
function borderLayers({ zoom, colors, focusOutline = null, borders = [] }: LayerOptions) {
  const overEverything = zoom < COLUMNS_FROM_ZOOM
  const parameters = overEverything
    ? ({ depthCompare: 'always', depthWriteEnabled: false } as const)
    : undefined
  // One layer per piece: deck.gl keeps a piece's built lines while its id stays, so panning only
  // builds the pieces that come into reach.
  const layers = borders.map(
    ({ id, lines }) =>
      new PathLayer<Lines[number]>({
        id,
        data: lines,
        getPath: (line) => line,
        getColor: colors.borderLine,
        getWidth: 1.5,
        widthUnits: 'pixels',
        parameters,
        updateTriggers: { getColor: colors.borderLine },
      }),
  )
  if (focusOutline) {
    layers.push(
      new PathLayer<Lines[number]>({
        id: 'focus-border',
        data: focusOutline.polygons.flat(),
        getPath: (ring) => ring,
        getColor: colors.focusBorder,
        getWidth: zoom < COLUMNS_FROM_ZOOM ? 2 : 3,
        widthUnits: 'pixels',
        jointRounded: true,
        capRounded: true,
        parameters,
        updateTriggers: { getColor: colors.focusBorder },
      }),
    )
  }
  return layers
}

/** The hand-off between hex-bins and single columns (ADR 0040): how far along it is (0 to 1), which
 * way it goes, and whether motion is reduced (then a crossfade, no sinking or rising). */
export interface Handoff {
  t: number
  toColumns: boolean
  fadeOnly: boolean
}

/** Eased, so the hand-off starts quickly and settles. */
const easeOut = (t: number) => 1 - (1 - t) ** 3

/**
 * The projects: hex-bins below the barangay level, single columns from it. Crossing between them,
 * the outgoing ones sink and fade while the incoming ones rise from the ground, so the group is
 * seen opening into its projects (and closing back); with motion reduced, they only crossfade.
 */
function siteLayers(options: LayerOptions) {
  const { zoom, handoff } = options
  const grouped = zoom < COLUMNS_FROM_ZOOM
  if (!handoff) return grouped ? hexLayers(options, zoom, 1, 1) : columnLayers(options, zoom, 1, 1)
  const coming = easeOut(handoff.t)
  const going = 1 - coming
  const scale = (share: number) => (handoff.fadeOnly ? 1 : Math.max(share, 0.001))
  // Each drawn at its own side's sizes: the last hex-bins, the first columns.
  const hexZoom = Math.min(zoom, COLUMNS_FROM_ZOOM - 1)
  const columnZoom = Math.max(zoom, COLUMNS_FROM_ZOOM)
  return handoff.toColumns
    ? [
        ...hexLayers(options, hexZoom, scale(going), going),
        ...columnLayers(options, columnZoom, scale(coming), coming),
      ]
    : [
        ...columnLayers(options, columnZoom, scale(going), going),
        ...hexLayers(options, hexZoom, scale(coming), coming),
      ]
}

const position =
  (sites: Sites) =>
  (row: number, { target }: { target: number[] }) => {
    target[0] = sites.lng[row]
    target[1] = sites.lat[row]
    return target as [number, number]
  }

function hexLayers(
  { mapped, colors, theme, focus = null, center }: LayerOptions,
  zoom: number,
  elevationScale: number,
  opacity: number,
) {
  const { sites, projects, average } = mapped
  // Zoomed in, only the sites around the center are grouped.
  const index =
    zoom >= HEX_NEAR_FROM_ZOOM && center
      ? nearCenter(mapped.index, sites, center[0], center[1], hexReach(zoom))
      : mapped.index
  const radius = hexRadiusMeters(zoom)
  // With a place in focus, its sites and the rest are binned apart, the rest faded back. Both
  // stay compared with the whole country.
  const groups =
    focus === null
      ? [{ id: 'project-hexes', rows: index, opacity: 1 }]
      : splitByFocus(index, sites, focus)
  const { getColorValue, getElevationValue } = hexValues(sites, projects, average)
  return groups.map(
    (group) =>
      new CountryHexagonLayer<number>({
        id: group.id,
        data: group.rows,
        opacity: group.opacity * opacity,
        getPosition: position(sites),
        radius,
        coverage: 0.88,
        extruded: true,
        elevationScale,
        pickable: opacity === 1, // clicking a hex zooms into it; not while it hands off
        gpuAggregation: false, // custom per-hex values below need CPU aggregation
        getElevationValue,
        // A fixed scale, not the tallest hex-bin in view: the same value is the same height.
        elevationDomain: [0, HEX_HEIGHT_VALUES],
        elevationRange: [0, HEX_HEIGHT_VALUES * HEX_RISE_PER_RADIUS * radius],
        getColorValue,
        // Average or below: calm. 1.5× the national rate: amber. 2× or more: red.
        colorScaleType: 'quantize',
        colorDomain: [average, average * 2.5],
        colorRange: colors.areas,
        material: { ambient: 0.6, diffuse: 0.5, shininess: 16 },
        updateTriggers: { colorRange: theme },
      }),
  )
}

function columnLayers(
  { mapped, colors, theme, selected = null, focus = null, hovered = null }: LayerOptions,
  zoom: number,
  elevationScale: number,
  opacity: number,
) {
  const { sites, projects } = mapped
  const openProject = selected !== null ? sites.project[selected] : null
  return [
    new ColumnLayer<number>({
      id: 'project-columns',
      data: mapped.index,
      opacity,
      getPosition: position(sites),
      getElevation: (row) => columnHeight(redFlagKinds(projects.redFlags[sites.project[row]])),
      elevationScale,
      getFillColor: (row) => {
        const color = colors.bands[projects.band[sites.project[row]]]
        if (keepsColor(sites, row, focus, openProject)) return color
        return [color[0], color[1], color[2], Math.round(color[3] * FADED_OUTSIDE_FOCUS)]
      },
      // Hexagons, point up like the hex-bins (deck.gl's hexbin), so a project looks the same shape
      // grouped or single: six sides, turned 30 degrees from deck.gl's flat-topped default.
      diskResolution: 6,
      angle: 30,
      radius: columnRadiusMeters(zoom),
      extruded: true,
      pickable: opacity === 1,
      highlightColor: colors.highlight,
      // The column under the pointer lights up; otherwise, while a card is open, its column.
      highlightedObjectIndex:
        hovered ??
        (selected !== null && mapped.column[selected] >= 0 ? mapped.column[selected] : -1),
      material: { ambient: 0.55, diffuse: 0.6, shininess: 24 },
      updateTriggers: { getFillColor: [theme, focus, openProject] },
    }),
  ]
}

/** How much of their color columns and hex-bins outside the place in focus keep. */
export const FADED_OUTSIDE_FOCUS = 0.1
