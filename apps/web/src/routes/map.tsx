import { createFileRoute, redirect } from '@tanstack/react-router'
import { MapScreen } from '../screens/MapScreen'
import { mapSearchSchema } from '../state/mapSearch'

export const Route = createFileRoute('/map')({
  validateSearch: mapSearchSchema,
  // A project's card is never on the Reports tab: an older link asking for both opens the map,
  // with the project's reports beside its card (ADR 0074).
  beforeLoad: ({ search }) => {
    if (search.view === 'reports' && search.project)
      throw redirect({
        to: '/map',
        search: { ...search, view: undefined, reports: true },
        replace: true,
      })
  },
  component: MapScreen,
})
