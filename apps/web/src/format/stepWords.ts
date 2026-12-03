import { DOCUMENT_FLAG_LABELS } from './documentFlags'
import { RED_FLAG_LABELS } from './redFlags'

/**
 * How the steps of processing a project read to a person: the five stages they fall into, plain
 * names for each step, and the API's summaries with codes and model names taken out of the way
 * (the model stays in the step's detail).
 */
export type StageKey = 'record' | 'ai' | 'satellite' | 'documents' | 'draft'

/** The stages in order. */
export const STAGE_PLAN: { key: StageKey; name: string }[] = [
  { key: 'record', name: 'Record' },
  { key: 'ai', name: 'AI review' },
  { key: 'satellite', name: 'Satellite' },
  { key: 'documents', name: 'Documents' },
  { key: 'draft', name: 'Draft' },
]

const NAMES: Record<string, { stage: StageKey; name: string }> = {
  'Read the record': { stage: 'record', name: 'Compare with the map' },
  'Build the record': { stage: 'record', name: 'Build the project' },
  'Place the sites': { stage: 'record', name: 'Locate the sites' },
  'Check the record': { stage: 'record', name: 'Check for red flags' },
  'AI review of the record': { stage: 'ai', name: 'AI review' },
  'Satellite check': { stage: 'satellite', name: 'Satellite check' },
  'Read the contract agreement': { stage: 'documents', name: 'Contract agreement' },
  'Read the notice of award': { stage: 'documents', name: 'Notice of award' },
  'Read the notice to proceed': { stage: 'documents', name: 'Notice to proceed' },
  'Read the advertisement': { stage: 'documents', name: 'Advertisement' },
  'Prepare the card': { stage: 'draft', name: 'Prepare the draft' },
}

/** The stage a step (by the name the API recorded it under) belongs to. */
export const stageOf = (name: string): StageKey => NAMES[name]?.stage ?? 'record'

/** The stage being worked on, from what the page says it is doing ("reading the notice of award…"). */
export function stageFromDoing(doing: string | null): StageKey | null {
  if (!doing) return null
  if (/AI is reviewing/i.test(doing)) return 'ai'
  if (/satellite/i.test(doing)) return 'satellite'
  if (/preparing the card/i.test(doing)) return 'draft'
  if (/^(fetching|reading|asking the AI about) the /i.test(doing)) return 'documents'
  if (/checking the record|starting the run/i.test(doing)) return 'record'
  return null
}

/** A step's name in plain words. */
export const plainName = (name: string): string => NAMES[name]?.name ?? name

const CODES: Record<string, string> = { ...RED_FLAG_LABELS, ...DOCUMENT_FLAG_LABELS }

/**
 * A summary without the model that wrote it (", by groq/openai/gpt-oss-120b") and with flag codes
 * ("doc_wrong_type") in words.
 */
export function plainSummary(summary: string): string {
  const withoutModel = summary.replace(/,? by [A-Za-z0-9._/-]+(?=[:;)]|$)/g, '')
  return withoutModel.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (code) => CODES[code] ?? code)
}

/** "5 things to look at: A; B" as its headline and its items (null for any other summary). */
export function itemsOf(summary: string): { headline: string; items: string[] } | null {
  const found = /^(\d+ things? to look at):\s*(.+)$/s.exec(summary)
  if (!found) return null
  const items = found[2]
    .split(/;\s+/)
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length ? { headline: found[1], items } : null
}

/** The first step of a changed project: its changes as a list, each exactly as the Changes column
 *  words it, taken from the step's detail so no value is reworded or cut (null for any other step). */
export function changesOf(
  detail: Record<string, unknown> | null | undefined,
): { headline: string; items: string[] } | null {
  const changes = detail?.changes
  if (detail?.comparison !== 'changed' || !Array.isArray(changes) || !changes.length) return null
  return { headline: 'Changed since the map’s data', items: changes.map(String) }
}

/** A skipped step that running the project again could fill in (no model, or the pictures' source, answered). */
export const canRetry = (status: string, summary: string): boolean =>
  status === 'skipped' && /gave an answer|didn.t answer/i.test(summary)

/** How long a step took, from the one before it finishing, in words ("" under a second). */
export function took(from: string | null, to: string): string {
  if (!from) return ''
  const seconds = Math.round((Date.parse(to) - Date.parse(from)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 1) return ''
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`
}
