import { MAX_BOUNDS } from './view'

/** What a geolocation failure means for the person, in plain words. */
export function locationProblem(code: number): string {
  if (code === 1) {
    return 'Location is turned off for this site. Allow it in your browser to see where you are.'
  }
  return 'Your location couldn’t be found right now. Try again in a moment.'
}

/** Whether a position is within the area the map can show (the Philippines plus some sea). */
export function insidePhilippinesArea(lng: number, lat: number): boolean {
  const [west, south, east, north] = MAX_BOUNDS
  return lng >= west && lng <= east && lat >= south && lat <= north
}
