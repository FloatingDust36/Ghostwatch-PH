import { createFileRoute, redirect } from '@tanstack/react-router'

// Published reports are now a view beside the map and the table; old links land there.
export const Route = createFileRoute('/reports')({
  beforeLoad: () => {
    throw redirect({ to: '/map', search: { view: 'reports' } })
  },
})
