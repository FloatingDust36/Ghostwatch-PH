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
