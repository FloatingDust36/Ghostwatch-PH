/**
 * The site's own explanations, shared by "About this map" and Ghost (A13, A18), so both always say
 * the same thing.
 */

/** What the bands mean, in the ledger's terms (ghostwatch_core.ledger.record.band). */
export const BAND_RULES = [
  'No red flags in the record.',
  'One or more kinds of red flag; the more kinds, the taller its column.',
]

/** The basemap's sources, credited in "About this map" as well as in the map's corner. */
export const BASEMAP = [
  {
    name: 'OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    license: 'ODbL',
  },
  { name: 'OpenMapTiles', url: 'https://openmaptiles.org/', license: 'BSD and CC-BY 4.0' },
  { name: 'OpenFreeMap', url: 'https://openfreemap.org/', license: 'map tiles' },
]

export const RED_FLAGS_ARE_NOT_FINDINGS =
  'Red flags are gaps or contradictions in the public record. They show where a closer look is ' +
  'warranted; they are not findings of wrongdoing, and many have ordinary explanations, such as a ' +
  'typing error.'

export const COLUMNS =
  'Each column is one site of a project. Each kind of red flag in the project’s record makes it ' +
  'taller, and its color gives the band. Zoomed out, nearby projects are grouped: a group’s height ' +
  'shows how many red flags its projects have together; its color compares their red flags per ' +
  'project with the whole country’s.'

export const PROCESSING_FINDINGS =
  'For some projects, GhostWatch processes the public record, DPWH’s photos, and the contract ' +
  'documents with an AI. A watcher checks each finding; only those that hold up are in the ' +
  'project’s card, under AI Findings, apart from its red flags and from citizen reports.'

export const BORDERS =
  'Borders and place names come from NAMRIA’s boundaries, published by OCHA, with the PSA’s ' +
  'official codes. The borders are approximate, not legal boundaries (those belong to the Land ' +
  'Management Bureau), so a spot right at a border may be named after its neighbor.'
