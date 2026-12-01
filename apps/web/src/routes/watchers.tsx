import { createFileRoute } from '@tanstack/react-router'
import { StaffScreen } from '../screens/StaffScreen'
import { watchersSearchSchema } from '../state/watchersSearch'

/** The watchers' signed-in area (ADR 0036). */
export const Route = createFileRoute('/watchers')({
  validateSearch: watchersSearchSchema,
  component: StaffScreen,
})
