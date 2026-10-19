import { MAX_BOUNDS } from './view'

/** What a geolocation failure means for the person, in plain words. */
export function locationProblem(code: number): string {
  if (code === 1) {
    return 'Location is turned off for this site. Allow it in your browser to see where you are.'
  }
  return 'Your location couldn’t be found right now. Try again in a moment.'
}

/**
 * The device's position, once. Rejects with a plain-language message: refused permission, no
 * fix, or a position outside the Philippines.
 */
export function currentPosition(): Promise<{ lng: number; lat: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('This browser can’t share its location.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!insidePhilippinesArea(coords.longitude, coords.latitude)) {
          reject(
            new Error(
              'You seem to be outside the Philippines. Search for a city or municipality instead.',
            ),
          )
        } else {
          resolve({ lng: coords.longitude, lat: coords.latitude })
        }
      },
      (error) => reject(new Error(locationProblem(error.code))),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    )
  })
}

/** Whether a position is within the area the map can show (the Philippines plus some sea). */
export function insidePhilippinesArea(lng: number, lat: number): boolean {
  const [west, south, east, north] = MAX_BOUNDS
  return lng >= west && lng <= east && lat >= south && lat <= north
}
