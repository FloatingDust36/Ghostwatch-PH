import { supabase } from './supabase'

/**
 * What reading a project's public contract documents found (A14, docs/specs/A14-document-intelligence.md):
 * written by the pipeline, readable by everyone (public documents, public findings).
 */
export interface DocumentFlag {
  code:
    | 'doc_contractor_mismatch'
    | 'doc_amount_mismatch'
    | 'doc_location_mismatch'
    | 'doc_date_mismatch'
    | 'doc_unreadable'
    | 'doc_scope_mismatch'
    | 'doc_inconsistent'
    | 'doc_wrong_type'
  /** The record's field, e.g. award_amount. */
  field: string | null
  /** What the record says. */
  value: string | null
  /** What the document says. */
  found: string | null
  /** The passage it was read from. */
  quote: string | null
  /** Raised by the comparison rules, or by the AI on reading (ADR 0030). */
  by?: 'rules' | 'ai'
}

export interface DocumentFinding {
  doc_type: 'contract_agreement' | 'notice_of_award' | 'notice_to_proceed' | 'advertisement'
  url: string
  /** read: facts taken; unreadable: no usable text; abstained: no free model could read it yet. */
  status: 'read' | 'unreadable' | 'abstained'
  /** provider/model, e.g. groq/openai/gpt-oss-120b. */
  reader: string | null
  red_flags: DocumentFlag[]
  checked_at: string
}

export async function documentFindings(project: string): Promise<DocumentFinding[]> {
  const { data, error } = await supabase()
    .from('document_findings')
    .select('doc_type, url, status, reader, red_flags, checked_at')
    .eq('contract_id', project)
  if (error) throw error
  return data as DocumentFinding[]
}
