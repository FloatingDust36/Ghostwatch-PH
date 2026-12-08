import { publishedProjects } from '../api/published'
import { openPublicData, type PublicData } from './publicData'
import { withOverlay } from './overlay'
export { withPublished, type Published, type PublishedEntry } from './published'
import { withPublished } from './published'
import { resetProgress } from './progress'
export { progressSnapshot, subscribeProgress, type LoadProgress } from './progress'

export * from './format'
export {
  DataFormatError,
  httpSource,
  openPublicData,
  type DataSource,
  type PublicData,
} from './publicData'

/** Where the public data lives: the dev server serves the newest published snapshot here. */
export const DATA_URL: string = import.meta.env.VITE_DATA_URL ?? '/data/latest'

let pending: Promise<PublicData> | undefined

/**
 * The app's one copy of the public data, opened on first use, with the projects administrators
 * published from the admin screen merged in (ADR 0029). A failure is kept (so the screen
 * can show it, instead of React retrying in a loop) until retryPublicData() clears it.
 */
export function loadPublicData(): Promise<PublicData> {
  pending ??= withOverlay(DATA_URL).then(async ({ source, builtAt }) => {
    // What a build folded into the files is in them; only the projects published since are read.
    const [data, published] = await Promise.all([
      openPublicData(source),
      publishedProjects(builtAt),
    ])
    return withPublished(data, published)
  })
  return pending
}

/** Forget a failed load, so the next loadPublicData() starts over. */
export function retryPublicData(): void {
  pending = undefined
  resetProgress()
}
