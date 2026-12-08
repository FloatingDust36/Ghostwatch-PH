import type { AiFinding, PhotoReview } from '../data/format'
import type { DocumentFinding } from './documents'
import { supabase } from './supabase'

/**
 * What GhostWatch's processing found in a published project, as a watcher accepted it: the AI's
 * review of the record, of DPWH's photos, and of its documents (ADR 0072). Public (only accepted
 * findings are ever published), and shown in the project's Reports, apart from citizens' reports.
 */
export interface ProcessingReport {
  contract_id: string
  published_at: string
  record: AiFinding[]
  /** The photos reviewed and what was accepted of what was seen in them (null: nothing). */
  photos: PhotoReview | null
  /** Only the documents with something accepted. */
  documents: DocumentFinding[]
}

export interface PublishedRow {
  contract_id: string
  published_at: string
  ai_review: AiFinding[] | null
  photo_review: PhotoReview | null
}

export type DocumentRow = DocumentFinding & { contract_id: string }

const ORDER = ['notice_of_award', 'contract_agreement', 'notice_to_proceed', 'advertisement']

/** The most recent this many published projects are read. */
const MOST = 500

export const findingCount = (report: ProcessingReport): number =>
  report.record.length +
  (report.photos?.findings.length ?? 0) +
  report.documents.reduce((n, d) => n + d.red_flags.length, 0)

/** Each published project's findings gathered, leaving out the projects with none. */
export function gather(
  published: PublishedRow[],
  documents: DocumentRow[],
  copies: { contract_id: string; doc_type: string }[] = [],
): ProcessingReport[] {
  return published
    .map((row) => ({
      contract_id: row.contract_id,
      published_at: row.published_at,
      record: row.ai_review ?? [],
      photos: row.photo_review?.findings.length ? row.photo_review : null,
      documents: documents
        .filter((d) => d.contract_id === row.contract_id)
        // A row published in an earlier shape has findings with no title: they can't be shown.
        .map((d) => ({
          ...d,
          red_flags: d.red_flags.filter((f) => f.title),
          copy: copies.some((c) => c.contract_id === d.contract_id && c.doc_type === d.doc_type),
        }))
        .filter((d) => d.red_flags.length > 0)
        .sort((a, b) => ORDER.indexOf(a.doc_type) - ORDER.indexOf(b.doc_type)),
    }))
    .filter((report) => findingCount(report) > 0)
}

export async function processingReports(project?: string): Promise<ProcessingReport[]> {
  let published = supabase()
    .from('projects')
    .select(
      'contract_id, published_at, ai_review:published_entry->record->ai_review, photo_review:published_entry->record->photo_review',
    )
    .not('published_entry', 'is', null)
    .order('published_at', { ascending: false })
    .limit(MOST)
  let documents = supabase()
    .from('document_findings')
    .select('contract_id, doc_type, url, status, reader, facts, red_flags, checked_at')
    .eq('status', 'read')
    .limit(MOST * ORDER.length)
  if (project) {
    published = published.eq('contract_id', project.toUpperCase())
    documents = documents.eq('contract_id', project.toUpperCase())
  }
  let kept = supabase().from('document_copies').select('contract_id, doc_type')
  if (project) kept = kept.eq('contract_id', project.toUpperCase())
  const [projects, found, copies] = await Promise.all([published, documents, kept])
  if (projects.error || found.error)
    throw new Error('The reports couldn’t be loaded. Please try again.')
  // A copy that cannot be listed only means its page is not offered: the finding shows as before.
  return gather(
    projects.data as unknown as PublishedRow[],
    found.data as DocumentRow[],
    copies.error ? [] : (copies.data ?? []),
  )
}
