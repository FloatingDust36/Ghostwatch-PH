/**
 * DPWH writes a project's description in capitals, and cuts long ones off with "…". These make
 * one readable as a title, by rule (A22): never by a model.
 */

const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'near', 'of', 'on', 'or',
  'per', 'the', 'to', 'under', 'via', 'with',
]) // prettier-ignore
const ACRONYMS = new Set([
  'ADB', 'BARMM', 'BIP', 'CAR', 'CSSP', 'DPWH', 'DRRM', 'GAA', 'HDPE', 'JICA', 'LGU', 'MWSS',
  'NCR', 'NHS', 'NIA', 'ODA', 'PMO', 'PNP', 'PVC', 'RC', 'SIPAG',
]) // prettier-ignore
const FIXED: Record<string, string> = { DEPED: 'DepEd', BRGY: 'Brgy', STD: 'Std' }
const ROMAN = /^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX)$/

function word(upper: string): string {
  if (FIXED[upper]) return FIXED[upper]
  if (ACRONYMS.has(upper) || ROMAN.test(upper)) return upper
  const ordinal = upper.match(/^(\d+)(ST|ND|RD|TH)$/)
  if (ordinal) return ordinal[1] + ordinal[2].toLowerCase()
  if (/\d/.test(upper)) return upper // 4STY, 8CL, 24MC0100: left as written
  return upper[0] + upper.slice(1).toLowerCase()
}

/**
 * A description as a title. One that already has lower-case letters is left as written; one in
 * capitals becomes Title Case, keeping acronyms, roman numerals, and codes such as "4STY".
 */
export function readableDescription(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (/[a-z]/.test(clean)) return clean
  let first = true
  let afterBreak = true
  return clean
    .split(/([A-Z0-9]+(?:['’][A-Z]+)?)/)
    .map((part, k) => {
      if (k % 2 === 0) {
        // The text between words: a colon, dash or bracket starts a new phrase.
        if (/[:–—(]|\s-\s/.test(part)) afterBreak = true
        return part
      }
      const shown = word(part)
      const small = SMALL_WORDS.has(part.toLowerCase()) && !first && !afterBreak
      first = false
      afterBreak = false
      return small ? part.toLowerCase() : shown
    })
    .join('')
}

/** A description cut after a whole word, with "…", when it is longer than `max` characters. */
export function shortDescription(text: string, max = 110): string {
  const title = readableDescription(text).replace(/\s*(\.{3}|…)\s*$/, '')
  if (title.length <= max) return title
  const cut = title.slice(0, max + 1)
  const atWord = cut.lastIndexOf(' ')
  const kept = (atWord > max / 2 ? cut.slice(0, atWord) : cut.slice(0, max)).replace(
    /[\s,;:\-–—/(]+$/,
    '',
  )
  return `${kept}…`
}
