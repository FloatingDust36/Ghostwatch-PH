import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { TrackScreen } from '../screens/TrackScreen'

export const Route = createFileRoute('/track')({
  // ?code=GW-XXXXX-XXXXX from "Track it" or "My reports"; checked by the API, not here.
  validateSearch: z.object({
    code: z.string().max(40).optional().catch(undefined),
  }),
  component: TrackScreen,
})
