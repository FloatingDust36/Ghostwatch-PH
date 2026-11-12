import { createFileRoute } from '@tanstack/react-router'

/**
 * The old address of the watchers' area (ADR 0036): links already sent (invites) still work. A
 * full reload, before anything reads the address, so an invite's sign-in details come along.
 */
export const Route = createFileRoute('/staff')({
  beforeLoad: () => {
    window.location.replace(`/watchers${window.location.search}${window.location.hash}`)
  },
})
