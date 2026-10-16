import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../screens/Placeholder'
import { mapSearchSchema } from '../state/mapSearch'

export const Route = createFileRoute('/')({
  validateSearch: mapSearchSchema,
  component: Placeholder,
})
