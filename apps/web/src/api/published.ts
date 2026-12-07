import type { Published } from '../data/published'
import { supabase } from './supabase'

/**
 * Projects administrators published from the admin screen (A17, ADR 0029), read with the
 * publishable key. A failure here never stops the map: it shows its files alone.
 */
export async function publishedProjects(): Promise<Published[]> {
  try {
    const { data, error } = await supabase()
      .from('projects')
      .select('contract_id, entry:published_entry')
      .not('published_entry', 'is', null)
      .order('contract_id')
    if (error) return []
    return data as unknown as Published[]
  } catch {
    return []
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
