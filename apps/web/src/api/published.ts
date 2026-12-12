import type { Published } from '../data/published'
import { supabase } from './supabase'

/** Supabase answers at most this many rows at a time, so the published projects are read in pages. */
export const PAGE = 1000

/**
 * Projects administrators published from the admin screen (A17, ADR 0029), read with the
 * publishable key, a page at a time in their fixed order, and only those published after `since`
 * (when a build ran). A failure here never stops the map: it
 * shows its files alone.
 */
export async function publishedProjects(since: string | null = null): Promise<Published[]> {
  try {
    const all: Published[] = []
    for (let from = 0; ; from += PAGE) {
      let query = supabase()
        .from('projects')
        .select('contract_id, entry:published_entry')
        .not('published_entry', 'is', null)
      // Those a build already folded into the files are not read again.
      if (since) query = query.gt('published_at', since)
      const { data, error } = await query.order('position').range(from, from + PAGE - 1)
      if (error) return []
      const page = data as unknown as Published[]
      all.push(...page)
      if (page.length < PAGE) return all
    }
  } catch {
    return []
  }
}

/** When an administrator published the project (null: not published, or not readable now). */
export async function publishedAt(contractId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase()
      .from('projects')
      .select('published_at')
      .eq('contract_id', contractId)
      .not('published_entry', 'is', null)
      .maybeSingle()
    if (error) return null
    return (data as { published_at: string | null } | null)?.published_at ?? null
  } catch {
    return null
  }
}

/** DPWH's answer behind a published project, exactly as received (null: none is public). */
export async function publishedRecord(contractId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase()
    .from('projects')
    .select('record:published_record')
    .eq('contract_id', contractId)
    .maybeSingle()
  if (error) throw error
  const record = (data as { record: string | null } | null)?.record
  return record ? (JSON.parse(record) as Record<string, unknown>) : null
}
