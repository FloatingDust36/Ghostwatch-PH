import { createFileRoute } from '@tanstack/react-router'
import { WatcherApply } from '../screens/WatcherApply'

/** Applying to be a watcher (A23). */
export const Route = createFileRoute('/become-a-watcher')({
  component: WatcherApply,
})
