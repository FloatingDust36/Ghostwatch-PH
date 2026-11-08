import { createFileRoute } from '@tanstack/react-router'
import { MapScreen } from '../screens/MapScreen'
import { mapSearchSchema } from '../state/mapSearch'

export const Route = createFileRoute('/map')({
  validateSearch: mapSearchSchema,
  component: MapScreen,
})
