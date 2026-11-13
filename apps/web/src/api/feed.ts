import { supabase } from './supabase'

/**
 * The public feed: published reports only, read with the publishable key (row-level security lets
 * the public read nothing else). Spec: docs/specs/A12-B8-reports.md (6).
 */
export interface PublishedReport {
  report_id: number
  body: string
  latitude: number
  longitude: number
  place_name: string | null
  contract_id: string | null
  photo_paths: string[]
  published_at: string
}

/** The most recent this many reports are listed; search and sort work on them. */
export const FEED_SIZE = 500

export async function publishedReports(project?: string): Promise<PublishedReport[]> {
  let query = supabase()
    .from('published_reports')
    .select('*')
    .order('published_at', { ascending: false })
    .limit(FEED_SIZE)
  if (project) query = query.eq('contract_id', project.toUpperCase())
  const { data, error } = await query
  if (error) throw new Error('The reports couldn’t be loaded. Please try again.')
  return data as PublishedReport[]
}

/** The newest published reports, for the home page. */
export async function latestReports(count: number): Promise<PublishedReport[]> {
  const { data, error } = await supabase()
    .from('published_reports')
    .select('*')
    .order('published_at', { ascending: false })
    .limit(count)
  if (error) throw new Error('The reports couldn’t be loaded.')
  return data as PublishedReport[]
}

/** The projects with published reports, each with how many (for the map's marks). */
export async function reportCounts(): Promise<Map<string, number>> {
  const { data, error } = await supabase()
    .from('published_reports')
    .select('contract_id')
    .not('contract_id', 'is', null)
    .limit(10_000)
  if (error) throw error
  const counts = new Map<string, number>()
  for (const { contract_id } of data as { contract_id: string }[]) {
    counts.set(contract_id, (counts.get(contract_id) ?? 0) + 1)
  }
  return counts
}

/** How many published reports a project has (for its card). */
export async function publishedCount(project: string): Promise<number> {
  const { count, error } = await supabase()
    .from('published_reports')
    .select('report_id', { count: 'exact', head: true })
    .eq('contract_id', project.toUpperCase())
  if (error) throw error
  return count ?? 0
}

/** A published photo's public address. */
export function photoUrl(path: string): string {
  return `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/report-photos/${path}`
}
