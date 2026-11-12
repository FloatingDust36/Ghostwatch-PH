/**
 * The conversation with Ghost lives only in the visitor's tab (A18 spec, Privacy): kept in
 * sessionStorage so it survives a reload, gone when the tab closes, never sent anywhere but to the
 * gateway with each step.
 */
import type { GhostMessage } from '../api/ghost'
import type { Turn } from './loop'

const KEY = 'gw-ghost'

export interface Conversation {
  /** What the gateway is sent: questions, tool calls and results, replies. */
  messages: GhostMessage[]
  /** What the panel shows: each question, the steps taken, the reply. */
  turns: Turn[]
}

export const EMPTY: Conversation = { messages: [], turns: [] }

export function loadConversation(): Conversation {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Conversation | null
    if (saved && Array.isArray(saved.messages) && Array.isArray(saved.turns)) return saved
  } catch {
    // Storage blocked or unreadable: start afresh.
  }
  return EMPTY
}

export function saveConversation(conversation: Conversation): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(conversation))
  } catch {
    // Storage blocked or full: the conversation still works for this page.
  }
}

export function clearConversation(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // nothing kept
  }
}
