import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ReportScreen } from '../screens/ReportScreen'

/** A coordinate in the search, kept only when it is a number within range. */
const coordinate = (min: number, max: number) =>
  z.coerce.number().min(min).max(max).optional().catch(undefined)

export const Route = createFileRoute('/report')({
  // ?project=24MC0100 when opened from a project's card; ?lat=…&lng=…&place=<PSA code> from the
  // place card's "Report what you see here" (the form's map starts there, the place outlined);
  // anything else is dropped.
  validateSearch: z.object({
    project: z
      .preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
      )
      .optional()
      .catch(undefined),
    lat: coordinate(-90, 90),
    lng: coordinate(-180, 180),
    place: z
      .string()
      .regex(/^\d{2,10}$/)
      .optional()
      .catch(undefined),
  }),
  component: ReportScreen,
})
