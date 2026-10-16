import { createFileRoute } from '@tanstack/react-router'
import { MapScreen } from '../screens/MapScreen'
import { mapSearchSchema } from '../state/mapSearch'

export const Route = createFileRoute('/')({
  validateSearch: mapSearchSchema,
  component: MapScreen,
})
