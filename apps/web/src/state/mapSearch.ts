import { z } from 'zod'
import { MAX_ZOOM } from '../map/view'

/**
 * The map's URL state, which makes links shareable. Anyone can edit a URL by hand, so every value
 * is checked: an invalid or out-of-range value is dropped (and its default used), never trusted.
 */
const bounded = (min: number, max: number) =>
  z.number().min(min).max(max).optional().catch(undefined)

// The router parses digit-only values as numbers, so a project ID may arrive as one.
const projectId = z
  .preprocess(
    (value) => (typeof value === 'number' ? String(value) : value),
    z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
  )
  .optional()
  .catch(undefined)

// Filters: comma-separated readable words ("roads,bridges"); unknown words are dropped later,
// against the data's own option list (state/filters.ts).
const words = z
  .string()
  .regex(/^[a-z0-9,-]{1,400}$/)
  .optional()
  .catch(undefined)

export const mapSearchSchema = z.object({
  lat: bounded(-90, 90),
  lng: bounded(-180, 180),
  zoom: bounded(0, MAX_ZOOM), // GhostWatch's zoom (map/view.ts)
  pitch: bounded(0, 85),
  bearing: bounded(-180, 180),
  project: projectId,
  category: words,
  region: words,
  band: words,
  flag: words,
  /** The table or the published reports instead of the map (the same projects and filters). */
  view: z.enum(['table', 'reports']).optional().catch(undefined),
  /** The open project's posts, slid in from the right (its card's View Reports). */
  reports: z.boolean().optional().catch(undefined),
  /** A published report the visitor sent (from the track page): shown first in Reports. */
  mine: z.coerce.number().int().positive().optional().catch(undefined),
})

export type MapSearch = z.infer<typeof mapSearchSchema>
