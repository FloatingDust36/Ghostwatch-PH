import { afterEach, expect, it, vi } from 'vitest'
import {
  clearConversation,
  EMPTY,
  loadConversation,
  saveConversation,
  type Conversation,
} from './conversation'

const ONE: Conversation = {
  messages: [
    { role: 'user', content: 'What does Worth a closer look mean?' },
    { role: 'assistant', content: 'Three or more kinds of red flag.' },
  ],
  turns: [
    {
      question: 'What does Worth a closer look mean?',
      steps: [{ tool: 'explain', label: 'Read the site’s explanation', ok: true }],
      reply: 'Three or more kinds of red flag.',
    },
  ],
}

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

it('keeps the conversation in the tab, and forgets it on request', () => {
  expect(loadConversation()).toEqual(EMPTY)
  saveConversation(ONE)
  expect(loadConversation()).toEqual(ONE)
  clearConversation()
  expect(loadConversation()).toEqual(EMPTY)
})

it('works without storage (blocked, or unreadable)', () => {
  sessionStorage.setItem('gw-ghost', '{not json')
  expect(loadConversation()).toEqual(EMPTY)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(() => saveConversation(ONE)).not.toThrow()
})
