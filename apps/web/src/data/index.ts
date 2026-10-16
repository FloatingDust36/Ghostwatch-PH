export * from './format'
export {
  DataFormatError,
  httpSource,
  openPublicData,
  type DataSource,
  type PublicData,
} from './publicData'

/** Where the public data lives: the dev server serves the local mock snapshot here. */
export const DATA_URL: string = import.meta.env.VITE_DATA_URL ?? '/data/mock'
