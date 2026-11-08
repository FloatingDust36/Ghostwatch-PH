import { httpSource, openPublicData, type PublicData } from './publicData'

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
 * The app's one copy of the public data, opened on first use. A failure is kept (so the screen
 * can show it, instead of React retrying in a loop) until retryPublicData() clears it.
 */
export function loadPublicData(): Promise<PublicData> {
  pending ??= openPublicData(httpSource(DATA_URL))
  return pending
}

/** Forget a failed load, so the next loadPublicData() starts over. */
export function retryPublicData(): void {
  pending = undefined
}
