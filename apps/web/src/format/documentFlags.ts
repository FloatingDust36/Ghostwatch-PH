import type { DocumentFinding, DocumentFlag } from '../api/documents'
import { contractorName, pesoExact } from './record'
import { documentName } from './redFlags'
import { shortDate } from './timeline'

const DATE_NAMES: Record<string, string> = {
  date_of_award: 'award date',
  contract_effectivity_date: 'notice-to-proceed date',
  start_date: 'start date',
  completion_date: 'completion date',
}

const amount = (value: string | null) => pesoExact(value == null ? null : Number(value))
const date = (value: string | null) => (value ? shortDate(value) : 'no date')

/** A document red flag in plain words: what the document says against what the record says. */
export function explainDocumentFlag(
  flag: DocumentFlag,
  docType: DocumentFinding['doc_type'],
): { title: string; detail: string } {
  const doc = `The ${documentName(docType)}`
  switch (flag.code) {
    case 'doc_contractor_mismatch':
      return {
        title: 'A different contractor',
        detail: `${doc} names ${flag.found}; the record names ${contractorName(flag.value)}.`,
      }
    case 'doc_amount_mismatch':
      return {
        title: 'A different contract amount',
        detail: `${doc} says ${amount(flag.found)}; the record says ${amount(flag.value)}.`,
      }
    case 'doc_location_mismatch':
      return {
        title: 'A different place',
        detail: `${doc} places the works in ${flag.found}; the record places them in ${flag.value}.`,
      }
    case 'doc_date_mismatch': {
      const name = DATE_NAMES[flag.field ?? ''] ?? 'date'
      return {
        title: `A different ${name}`,
        detail: `${doc} says ${date(flag.found)}; the record says ${date(flag.value)}, more than 30 days apart.`,
      }
    }
    case 'doc_scope_mismatch':
      return { title: 'Describes different work or a different place', detail: flag.found ?? '' }
    case 'doc_inconsistent':
      return { title: 'Contradicts itself', detail: flag.found ?? '' }
    case 'doc_wrong_type':
      return {
        title: `Not the ${documentName(docType)} its link says`,
        detail: flag.found ?? '',
      }
    case 'doc_unreadable':
      return flag.field === 'contract_id'
        ? {
            title: 'Written for another contract',
            detail: `${doc} linked to this project is for contract ${flag.found}.`,
          }
        : {
            title: 'Couldn’t be read',
            detail: `${doc} is linked but has no readable text${flag.found ? ` (${flag.found})` : ''}.`,
          }
  }
}

/** "gpt-oss-120b" from "groq/openai/gpt-oss-120b". */
export function readerName(reader: string | null): string {
  return reader ? (reader.split('/').at(-1) ?? reader).replace(/:free$/, '') : 'a free AI model'
}

/** Short names for the document red flags (the Evaluation tab's rows). */
export const DOCUMENT_FLAG_LABELS: Record<DocumentFlag['code'], string> = {
  doc_contractor_mismatch: 'A different contractor',
  doc_amount_mismatch: 'A different contract amount',
  doc_location_mismatch: 'A different place',
  doc_date_mismatch: 'A different date',
  doc_unreadable: 'Couldn’t be read, or for another contract',
  doc_scope_mismatch: 'Describes different work or a different place',
  doc_inconsistent: 'Contradicts itself',
  doc_wrong_type: 'Not the document its link says',
}
