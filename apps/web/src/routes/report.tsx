import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ReportScreen } from '../screens/ReportScreen'

export const Route = createFileRoute('/report')({
  // ?project=24MC0100 when opened from a project's card; anything else is dropped.
  validateSearch: z.object({
    project: z
      .preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
      )
      .optional()
      .catch(undefined),
  }),
  component: ReportScreen,
})
