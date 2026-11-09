import { describe, expect, it } from 'vitest'
import type { DocumentFlag } from '../api/documents'
import { explainDocumentFlag, readerName } from './documentFlags'

const flag = (changes: Partial<DocumentFlag>): DocumentFlag => ({
  code: 'doc_amount_mismatch',
  field: null,
  value: null,
  found: null,
  quote: null,
  ...changes,
})

describe('explainDocumentFlag', () => {
  it('says what the document says against what the record says', () => {
    expect(
      explainDocumentFlag(
        flag({
          code: 'doc_contractor_mismatch',
          value: 'REEM CONSTRUCTION (47593)',
          found: 'Other Inc.',
        }),
        'contract_agreement',
      ),
    ).toEqual({
      title: 'A different contractor',
      detail: 'The contract agreement names Other Inc.; the record names REEM CONSTRUCTION.',
    })
    expect(
      explainDocumentFlag(
        flag({
          code: 'doc_location_mismatch',
          field: 'provinces',
          value: 'Cotabato',
          found: 'Capiz',
        }),
        'notice_to_proceed',
      ).detail,
    ).toBe('The notice to proceed places the works in Capiz; the record places them in Cotabato.')
    expect(
      explainDocumentFlag(
        flag({
          code: 'doc_date_mismatch',
          field: 'date_of_award',
          value: '2022-10-12',
          found: '2022-11-18',
        }),
        'notice_of_award',
      ).title,
    ).toBe('A different award date')
  })

  it('tells a document for another contract from one with no text', () => {
    expect(
      explainDocumentFlag(
        flag({ code: 'doc_unreadable', field: 'contract_id', found: '24MC0199' }),
        'notice_of_award',
      ),
    ).toEqual({
      title: 'Written for another contract',
      detail: 'The notice of award linked to this project is for contract 24MC0199.',
    })
    expect(
      explainDocumentFlag(flag({ code: 'doc_unreadable', found: 'not found' }), 'advertisement')
        .title,
    ).toBe('Couldn’t be read')
  })
})

describe('the AI’s own flags', () => {
  it('say what the model noticed, in its words', () => {
    const noticed = 'The document is a notice to proceed, not a contract agreement.'
    expect(
      explainDocumentFlag(flag({ code: 'doc_wrong_type', found: noticed }), 'contract_agreement'),
    ).toEqual({ title: 'Not the contract agreement its link says', detail: noticed })
    expect(
      explainDocumentFlag(flag({ code: 'doc_inconsistent', found: 'x' }), 'notice_of_award').title,
    ).toBe('Contradicts itself')
  })
})

describe('readerName', () => {
  it('names the model without its provider', () => {
    expect(readerName('groq/openai/gpt-oss-120b')).toBe('gpt-oss-120b')
    expect(readerName('openrouter/google/gemma-4-31b-it:free')).toBe('gemma-4-31b-it')
    expect(readerName(null)).toBe('a free AI model')
  })
})
