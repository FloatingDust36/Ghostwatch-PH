import { z } from 'zod'

/**
 * The watchers page's place in its address, so Back and Forward move between its tabs and open
 * items instead of leaving the page. Anyone can edit an address by hand, so every value is checked:
 * a bad one is dropped (and its default used). The first tab, Review Reports, is the default and
 * stays out of the address.
 */
export const watchersSearchSchema = z.object({
  tab: z.enum(['projects', 'team', 'audit', 'errors']).optional().catch(undefined),
  /** The report open in Review Reports. */
  report: z.number().int().positive().optional().catch(undefined),
  /** The project open in Import Project (the router reads digit-only values as numbers). */
  project: z
    .preprocess(
      (value) => (typeof value === 'number' ? String(value) : value),
      z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
    )
    .optional()
    .catch(undefined),
  /** The part of that project's page picked. With none (out of the address) it opens on the red
   *  flags beside the card, or on the card itself on a narrow screen. */
  section: z.enum(['flags', 'ai', 'photos', 'documents']).optional().catch(undefined),
})
