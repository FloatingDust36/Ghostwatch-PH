import { createFileRoute } from '@tanstack/react-router'
import { Landing } from '../screens/Landing'

/** The home page. */
export const Route = createFileRoute('/')({
  component: Landing,
})
