import '@tanstack/react-router'

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** How many history steps a project's page on the watchers page is from the list. */
    stepsIn?: number
    /** This step opened the map's drawer of a project's reports, so closing it can go back. */
    drawer?: boolean
  }
}
