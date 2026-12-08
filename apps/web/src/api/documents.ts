import type { Box } from '../ocr/positions'

/**
 * What the AI found in a project's public contract documents (A14, ADR 0070): published from the
 * admin screen, readable by everyone (public documents, accepted findings only). Read for the
 * public in processing.ts.
 */
export interface DocumentNote {
  /** `doc_type:n`. */
  key: string
  title: string
  why: string
  /** The page it rests on, from 1. */
  page: number
  /** The passage, as that page's text has it, when it rests on words. */
  quote: string | null
  /** Where that passage is on the page: the lines it runs over, if it could be placed. */
  marks?: Box[]
  /** The record's fields it rests on, with their values. */
  fields: { path: string; value: string }[]
}

export interface DocumentFinding {
  doc_type: 'contract_agreement' | 'notice_of_award' | 'notice_to_proceed' | 'advertisement'
  url: string
  /** read: reviewed; unreadable: no usable text; abstained: no free model could read it yet. */
  status: 'read' | 'unreadable' | 'abstained'
  /** provider/model, e.g. groq/openai/gpt-oss-120b. */
  reader: string | null
  /** What the AI found (the column keeps its first name). */
  red_flags: DocumentNote[]
  checked_at: string
  /** How many pages the document has and which of them were read (a long one is read in part). */
  facts?: { pages?: number; read_pages?: number[]; not_read?: number[] }
  /** A copy of the document is kept with the findings (ADR 0082): its pages can be shown. */
  copy?: boolean
}
