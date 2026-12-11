/**
 * Applying to be a watcher, and checking on an application by its code (A23).
 */
import { API_URL } from './reports'

export interface NewApplication {
  name: string
  email: string
  /** Their city or municipality. */
  place: string
  reason: string
}

export type ApplicationStatus = 'received' | 'approved' | 'declined'

/** What the code shows: only the status and, if declined, why. */
export interface TrackedApplication {
  status: ApplicationStatus
  reason: string | null
  sent_at: string
  decided_at: string | null
}

/** The API said no, with a message meant for the person (or the network failed). */
export class ApplicationError extends Error {}

async function detail(response: Response, otherwise: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown }
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // not JSON: fall through to the general message
  }
  return otherwise
}

/** Send an application; returns its code, shown once. */
export async function sendApplication(
  application: NewApplication,
  fetcher = fetch,
): Promise<string> {
  let response: Response
  try {
    response = await fetcher(`${API_URL}/watcher-applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(application),
    })
  } catch {
    throw new ApplicationError(
      'Your application couldn’t be sent: check your connection and try again.',
    )
  }
  if (response.status !== 201) {
    throw new ApplicationError(
      await detail(response, 'Your application couldn’t be sent. Check it and try again.'),
    )
  }
  return ((await response.json()) as { code: string }).code
}

export async function checkApplication(code: string, fetcher = fetch): Promise<TrackedApplication> {
  let response: Response
  try {
    response = await fetcher(`${API_URL}/watcher-applications/${encodeURIComponent(code.trim())}`)
  } catch {
    throw new ApplicationError('Couldn’t check: check your connection and try again.')
  }
  if (!response.ok) {
    throw new ApplicationError(await detail(response, 'Couldn’t check just now. Please try again.'))
  }
  return (await response.json()) as TrackedApplication
}
