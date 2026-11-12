import { createFileRoute } from '@tanstack/react-router'
import { StaffScreen } from '../screens/StaffScreen'

/** The watchers' signed-in area (ADR 0036). */
export const Route = createFileRoute('/watchers')({
  component: StaffScreen,
})
