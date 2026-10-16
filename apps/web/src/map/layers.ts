import { HexagonLayer } from '@deck.gl/aggregation-layers'
import { ColumnLayer } from '@deck.gl/layers'
import { NOT_SCORED, SCORE_SCALE, type Points } from '../data'
import type { MapColors } from './colors'
import { COLUMNS_FROM_ZOOM, hexRadiusMeters } from './view'

/** The projects that have a location, as indexes into the full points arrays. */
export interface MappedPoints {
  index: Uint32Array
  /** The reverse: a project's position in `index` (its column), or -1 if it has no location. */
  column: Int32Array
  points: Points
  /** The national average of bandWeight: what a hex is compared against. */
  average: number
}

export function mappedPoints(points: Points): MappedPoints {
  const index = new Uint32Array(points.count)
  const column = new Int32Array(points.count).fill(-1)
  let n = 0
  let total = 0
  for (let i = 0; i < points.count; i++) {
    if (!Number.isNaN(points.lng[i]) && !Number.isNaN(points.lat[i])) {
      column[i] = n
      index[n++] = i
      total += bandWeight(points.band[i])
    }
  }
  return { index: index.slice(0, n), column, points, average: n ? total / n : 0 }
}

/** Column height in meters: a floor so every project shows, then rising with the risk score. */
export function columnHeight(scoreByte: number): number {
  if (scoreByte === NOT_SCORED) return 20
  return 30 + (scoreByte / SCORE_SCALE) ** 1.5 * 1100
}

/** How much a project counts toward its hex-bin's color: mostly the top band. */
export function bandWeight(band: number): number {
  if (band === 2) return 1
  if (band === 1) return 0.15
  return 0
}

/**
 * Pseudo-projects at the national average added to every hex, so small samples stay calm: with
 * 50, one flagged project among five stays "usual" (1.25× the average), while 60 among 300 is
 * still clearly "much higher" (3.3×).
 */
export const SMOOTHING = 50

/**
 * A hex's color value: its share of flagged projects, pulled toward the national average by
 * SMOOTHING. Five projects with one flagged stay near average; 300 with 60 flagged do not.
 */
export function hexShare(projects: ArrayLike<number>, band: Uint8Array, average: number): number {
  let sum = 0
  for (let k = 0; k < projects.length; k++) sum += bandWeight(band[projects[k]])
  return (sum + SMOOTHING * average) / (projects.length + SMOOTHING)
}

/** A hex's height value: how many projects there warrant a closer look, square-rooted so the
 * densest cities don't flatten the rest of the country. */
export function hexHeight(projects: ArrayLike<number>, band: Uint8Array): number {
  let flagged = 0
  for (let k = 0; k < projects.length; k++) if (band[projects[k]] === 2) flagged++
  return Math.sqrt(flagged)
}

export function projectLayers({
  mapped,
  zoom,
  colors,
  theme,
  selected = null,
}: {
  mapped: MappedPoints
  zoom: number
  colors: MapColors
  theme: string
  /** The open project (a project index), kept highlighted while its card is open. */
  selected?: number | null
}) {
  const { points, index, average } = mapped
  const position = (i: number, { target }: { target: number[] }) => {
    target[0] = points.lng[i]
    target[1] = points.lat[i]
    return target as [number, number]
  }

  if (zoom < COLUMNS_FROM_ZOOM) {
    const radius = hexRadiusMeters(zoom)
    return [
      new HexagonLayer<number>({
        id: 'project-hexes',
        data: index,
        getPosition: position,
        radius,
        coverage: 0.88,
        extruded: true,
        pickable: true, // clicking a hex zooms into it
        gpuAggregation: false, // custom per-hex values below need CPU aggregation
        getElevationValue: (projects: number[]) => hexHeight(projects, points.band),
        elevationRange: [0, radius * 8],
        getColorValue: (projects: number[]) => hexShare(projects, points.band, average),
        // Average or below: calm. 1.5× the national share: amber. 2× or more: red.
        colorScaleType: 'quantize',
        colorDomain: [average, average * 2.5],
        colorRange: colors.bands,
        material: { ambient: 0.6, diffuse: 0.5, shininess: 16 },
        updateTriggers: { colorRange: theme },
      }),
    ]
  }

  return [
    new ColumnLayer<number>({
      id: 'project-columns',
      data: index,
      getPosition: position,
      getElevation: (i) => columnHeight(points.score[i]),
      getFillColor: (i) => {
        const band = points.band[i]
        return band === NOT_SCORED ? colors.unscored : colors.bands[band]
      },
      diskResolution: 4,
      angle: 45, // squares, aligned with the screen when the map faces north
      radius: 40,
      extruded: true,
      pickable: true,
      autoHighlight: true,
      highlightColor: colors.highlight,
      // While a card is open its column stays highlighted (hovering others is paused).
      highlightedObjectIndex:
        selected !== null && mapped.column[selected] >= 0 ? mapped.column[selected] : undefined,
      material: { ambient: 0.55, diffuse: 0.6, shininess: 24 },
      updateTriggers: { getFillColor: theme },
    }),
  ]
}
