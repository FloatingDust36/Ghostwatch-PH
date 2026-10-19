import type { Signal } from '../data'
import { pesoShort } from './record'

export interface SignalText {
  /** What was noticed, with its number: "Only 1 company bid". */
  title: string
  /** Why it can matter, in plain words. Never says or implies wrongdoing. */
  detail: string
  /** Another project this signal points to, if any (opened from the card). */
  related?: string
}

const percent = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`

/** A signal in plain language, for people who don't know procurement terms. */
export function explainSignal(signal: Signal): SignalText {
  switch (signal.code) {
    case 'few_bidders':
      return {
        title: signal.bidders === 1 ? 'Only 1 company bid' : `Only ${signal.bidders} companies bid`,
        detail:
          'Public contracts usually draw several bidders. With so few, the price was hardly tested against others.',
      }
    case 'near_ceiling':
      return {
        title: `Awarded at ${percent(signal.award_to_abc)} of the maximum allowed price`,
        detail:
          'Every contract has an approved budget ceiling (ABC), the most the government may pay. Most are awarded a few percent below it.',
      }
    case 'fast_finish':
      return {
        title: `Marked complete ${signal.days} days after work began`,
        detail: `Similar projects (${signal.peers}) took about ${signal.peer_median_days} days. A much faster finish is worth checking against the work on site.`,
      }
    case 'near_duplicate':
      return {
        title: `Its description is ${percent(signal.similarity, 0)} the same as another project’s`,
        detail: `${signal.similar_to} has almost the same description. It’s worth checking that the two are different pieces of work.`,
        related: signal.similar_to,
      }
    case 'concentration':
      return {
        title: `This contractor won ${percent(signal.share, 0)} of contracts in its area`,
        detail: `In ${signal.area}, ${signal.period}. When one company wins this often, competition may be limited.`,
      }
    case 'doc_mismatch':
      return {
        title: `The ${documentName(signal.document)} says ${pesoShort(signal.document_value)}; the record says ${pesoShort(signal.record_value)}`,
        detail: 'The contract document and the public record disagree. One of them may be wrong.',
      }
    case 'location_mismatch': {
      const one = signal.sites.length === 1
      return {
        title: `${one ? '1 site is' : `${signal.sites.length} sites are`} labelled ${signal.labelled}, but ${one ? 'its map point is' : 'their map points are'} in ${signal.found}`,
        detail:
          'The record names one place and its map points show another. It may be a slip (some cities and municipalities share a name across provinces), but it’s worth checking where the work really is.',
      }
    }
  }
}

export function documentName(code: string): string {
  return (
    {
      contract_agreement: 'contract agreement',
      notice_of_award: 'notice of award',
      notice_to_proceed: 'notice to proceed',
      advertisement: 'advertisement',
    }[code] ?? code.replaceAll('_', ' ')
  )
}
