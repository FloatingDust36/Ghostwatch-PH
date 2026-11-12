import { API_URL } from './reports'

/** One message of a conversation with Ghost, as the gateway takes it (apps/api ghost.py). */
export interface GhostMessage {
  role: 'user' | 'assistant' | 'tool'
  content?: string | null
  tool_calls?: GhostCall[]
  tool_call_id?: string
}

export interface GhostCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

/** A step's answer: the tools to run, or Ghost's reply. */
export type GhostStep =
  | { type: 'tools'; calls: GhostCall[]; model: string }
  | { type: 'reply'; text: string; model: string }

/** The gateway said no (busy, too many questions, a broken conversation), with a message meant
 * for the visitor, or the network failed. */
export class GhostError extends Error {
  /** The gateway's status (429 limits, 503 busy), or null when it couldn't be reached. */
  readonly status: number | null

  constructor(message: string, status: number | null) {
    super(message)
    this.status = status
  }
}

/** One step of Ghost's loop: the conversation and the map's view, to the gateway. */
export async function ghostStep(
  messages: GhostMessage[],
  view: Record<string, unknown>,
  fetcher = fetch,
): Promise<GhostStep> {
  let response: Response
  try {
    response = await fetcher(`${API_URL}/ghost/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, view }),
    })
  } catch {
    throw new GhostError('Ghost couldn’t be reached: check your connection and try again.', null)
  }
  if (!response.ok) {
    let message = 'Ghost ran into a problem. Please try again.'
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      // not JSON: the general message
    }
    throw new GhostError(message, response.status)
  }
  return (await response.json()) as GhostStep
}
