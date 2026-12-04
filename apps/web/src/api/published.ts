import type { Published } from '../data/published'
import { supabase } from './supabase'

/**
 * Projects administrators published from the admin screen (A17, ADR 0029), read with the
 * publishable key. A failure here never stops the map: it shows its files alone.
 */
export async function publishedProjects(): Promise<Published[]> {
  try {
    const { data, error } = await supabase()
      .from('published_projects')
      .select('contract_id, entry')
      .order('contract_id')
    if (error) return []
    return data as Published[]
  } catch {
    return []
  }
}

/** DPWH's answer behind a published project, exactly as received (null: none is public). */
export async function publishedRecord(contractId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase()
    .from('published_records')
    .select('record')
    .eq('contract_id', contractId)
    .maybeSingle()
  if (error) throw error
  return data ? (JSON.parse((data as { record: string }).record) as Record<string, unknown>) : null
}
