import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { FeedScreen } from '../screens/FeedScreen'

export const Route = createFileRoute('/reports')({
  // ?project=24MC0100 shows one project's reports (from its card).
  validateSearch: z.object({
    project: z
      .preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
      )
      .optional()
      .catch(undefined),
  }),
  component: FeedScreen,
})
