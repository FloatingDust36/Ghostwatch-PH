import { RED_FLAG_LABELS } from './redFlags'

/**
 * How the steps of processing a project read to a person: the five stages they fall into, plain
 * names for each step, and the API's summaries with codes and model names taken out of the way
 * (the model stays in the step's detail).
 */
export type StageKey = 'record' | 'ai' | 'photos' | 'documents' | 'draft'

/** The stages in order. */
export const STAGE_PLAN: { key: StageKey; name: string }[] = [
  { key: 'record', name: 'Record' },
  { key: 'ai', name: 'AI Review' },
  { key: 'photos', name: 'Photos' },
  { key: 'documents', name: 'Documents' },
  { key: 'draft', name: 'Draft' },
]

const NAMES: Record<string, { stage: StageKey; name: string }> = {
  'Read the record': { stage: 'record', name: 'Compare with the Map' },
  'Build the record': { stage: 'record', name: 'Build the Project' },
  'Place the sites': { stage: 'record', name: 'Locate the Sites' },
  'Check the record': { stage: 'record', name: 'Check for Red Flags' },
  'AI review of the record': { stage: 'ai', name: 'AI Review' },
  'Photo review': { stage: 'photos', name: 'Photo Review' },
  'Read the contract agreement': { stage: 'documents', name: 'Contract Agreement' },
  'Read the notice of award': { stage: 'documents', name: 'Notice of Award' },
  'Read the notice to proceed': { stage: 'documents', name: 'Notice to Proceed' },
  'Read the advertisement': { stage: 'documents', name: 'Advertisement' },
  'Prepare the card': { stage: 'draft', name: 'Prepare the Draft' },
}

/** The stage a step (by the name the API recorded it under) belongs to. */
export const stageOf = (name: string): StageKey => NAMES[name]?.stage ?? 'record'

/** The stage being worked on, from what the page says it is doing ("reading the notice of award…"). */
export function stageFromDoing(doing: string | null): StageKey | null {
  if (!doing) return null
  if (/AI is reviewing/i.test(doing)) return 'ai'
  if (/photo/i.test(doing)) return 'photos'
  if (/preparing the card/i.test(doing)) return 'draft'
  if (/^(fetching|reading|asking the AI about) the /i.test(doing)) return 'documents'
  if (/checking the record|starting the run/i.test(doing)) return 'record'
  return null
}

/** A step's name in plain words. */
export const plainName = (name: string): string => NAMES[name]?.name ?? name

const CODES: Record<string, string> = { ...RED_FLAG_LABELS }

/**
 * A summary without the model that wrote it (", by groq/openai/gpt-oss-120b", ", by x/y:free")
 * and with flag codes ("doc_wrong_type") in words.
 */
export function plainSummary(summary: string): string {
  const withoutModel = summary.replace(/,? by [A-Za-z0-9._/-]+(?::free)?(?= \(|[:;)]|$)/g, '')
  return withoutModel.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (code) => CODES[code] ?? code)
}

/** What a step found, as a headline over a list: a changed project's changes, its red flags, or the
 *  AI's findings (on the record, the photos or a document). Each item is taken whole from the step's
 *  detail, so none is reworded or cut (null for a step with nothing to list). */
export function listOf(
  summary: string,
  detail: Record<string, unknown> | null | undefined,
): { headline: string; items: string[] } | null {
  const changes = detail?.changes
  if (detail?.comparison === 'changed' && Array.isArray(changes) && changes.length)
    return { headline: 'Changed since the map’s data', items: changes.map(String) }
  const found = detail?.findings ?? detail?.red_flags
  if (!Array.isArray(found)) return null
  const items = [
    ...new Set(
      (found as { title?: string; code?: string }[])
        .map((f) => f.title ?? CODES[f.code ?? ''] ?? f.code ?? '')
        .filter(Boolean),
    ),
  ]
  if (!items.length) return null
  const text = plainSummary(summary)
  const colon = text.indexOf(':')
  return { headline: colon < 0 ? text : text.slice(0, colon), items }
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
