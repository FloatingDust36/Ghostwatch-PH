import type { EvaluationCounts } from '../api/staff'

/**
 * The Evaluation tab's numbers (A11 part, docs/specs/A11-evaluation-from-reviews.md): shares
 * with their counts, never a percentage over too few checks.
 */
export const TOO_FEW = 5

export interface Share {
  /** null when there are fewer than TOO_FEW checks. */
  value: number | null
  of: number
}

export const share = (part: number, of: number): Share => ({
  value: of >= TOO_FEW ? part / of : null,
  of,
})

/** "93% (of 14)", or "too few (3)". */
export function shareText({ value, of }: Share): string {
  return value === null ? `too few (${of})` : `${Math.round(value * 100)}% (of ${of})`
}

/** The names the AI reads, as people say them. */
export const FACT_LABELS: Record<string, string> = {
  contract_id: 'Contract ID',
  contractor: 'Contractor',
  contract_amount: 'Contract amount',
  barangay: 'Barangay',
  municipality: 'City or municipality',
  province: 'Province',
  date_of_award: 'Award date',
  notice_to_proceed_date: 'Notice-to-proceed date',
  start_date: 'Start date',
  completion_date: 'Completion date',
  scope: 'Contract name',
}

export const SOURCE_LABELS = {
  ledger: 'The record’s checks',
  rules: 'Document rules',
  ai: 'The AI, on reading',
} as const

export interface Evaluation {
  facts: { fact: string; label: string; read: number; checked: number; accuracy: Share }[]
  flags: {
    source: keyof typeof SOURCE_LABELS
    code: string
    raised: number
    reviewed: number
    unreviewed: number
    precision: Share
  }[]
  /** The share of all reviewed red flags that held up: the line each code reads against. */
  baseline: Share
  documents: { linked: number; read: Share; unreadable: Share; abstained: Share; notFetched: Share }
}

export function evaluate(counts: EvaluationCounts): Evaluation {
  const facts = counts.facts.map((f) => ({
    fact: f.fact,
    label: FACT_LABELS[f.fact] ?? f.fact,
    read: f.read,
    checked: f.right + f.wrong,
    accuracy: share(f.right, f.right + f.wrong),
  }))
  const flags = counts.flags.map((f) => ({
    source: f.source,
    code: f.code,
    raised: f.raised,
    reviewed: f.held + f.not_held,
    unreviewed: f.raised - f.held - f.not_held,
    precision: share(f.held, f.held + f.not_held),
  }))
  const held = counts.flags.reduce((n, f) => n + f.held, 0)
  const reviewed = counts.flags.reduce((n, f) => n + f.held + f.not_held, 0)
  const d = counts.documents
  const linked = (d.read ?? 0) + (d.unreadable ?? 0) + (d.abstained ?? 0) + (d.not_fetched ?? 0)
  return {
    facts,
    flags,
    baseline: share(held, reviewed),
    documents: {
      linked,
      read: share(d.read ?? 0, linked),
      unreadable: share(d.unreadable ?? 0, linked),
      abstained: share(d.abstained ?? 0, linked),
      notFetched: share(d.not_fetched ?? 0, linked),
    },
  }
}
