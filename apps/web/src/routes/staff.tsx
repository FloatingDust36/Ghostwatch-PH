import { createFileRoute } from '@tanstack/react-router'
import { StaffScreen } from '../screens/StaffScreen'

export const Route = createFileRoute('/staff')({
  component: StaffScreen,
})
