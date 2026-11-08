import { createRootRoute, Outlet } from '@tanstack/react-router'
import { StatusPanel } from '../components/StatusPanel'

export const Route = createRootRoute({
  component: Outlet,
  errorComponent: () => (
    <StatusPanel
      title="Something went wrong"
      action={{ label: 'Reload', onClick: () => window.location.reload() }}
    >
      <p>The page hit an unexpected problem. Reloading usually fixes it.</p>
    </StatusPanel>
  ),
  notFoundComponent: () => (
    <StatusPanel
      title="This page doesn’t exist"
      action={{ label: 'Go to the map', onClick: () => window.location.assign('/map') }}
    />
  ),
})
