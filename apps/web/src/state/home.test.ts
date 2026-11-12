import { expect, it } from 'vitest'
import type { PublicData } from '../data'
import { homeFacts, pesoBillions } from './home'

const lookups = {
  red_flags: ['no_components', 'no_coordinates', 'far_offshore', 'budget_zero'],
  statuses: ['On-Going', 'Completed'],
  category_groups: ['Roads', 'Flood Control and Drainage'],
}

/** Five projects: flags as bits of lookups.red_flags, status and group as lookup indexes. */
function data(rows: { flags: number; status: number; group: number; award: number }[]) {
  return {
    manifest: { lookups },
    projects: {
      count: rows.length,
      redFlags: Uint32Array.from(rows.map((r) => r.flags)),
      status: Uint8Array.from(rows.map((r) => r.status)),
      categoryGroup: Uint8Array.from(rows.map((r) => r.group)),
      award: Float32Array.from(rows.map((r) => r.award)),
    },
  } as unknown as Pick<PublicData, 'projects' | 'manifest'>
}

it('counts completed projects with no location, the flood-control ones, and the flagged', () => {
  const facts = homeFacts(
    data([
      { flags: 0b0010, status: 1, group: 1, award: 2e9 }, // completed flood control, no coordinates
      { flags: 0b0001, status: 1, group: 0, award: 1e9 }, // completed road, no components
      { flags: 0b0010, status: 0, group: 1, award: 5e9 }, // on-going: not counted as completed
      { flags: 0b1000, status: 1, group: 1, award: 3e9 }, // completed, located, another flag
      { flags: 0, status: 1, group: 1, award: Number.NaN }, // nothing noticed
    ]),
  )
  expect(facts.projects).toBe(5)
  expect(facts.flagged).toBe(4)
  expect(facts.completedNoLocation).toEqual({ count: 2, pesos: 3e9 })
  expect(facts.floodNoLocation).toEqual({ count: 1, pesos: 2e9 })
})

it('says pesos in billions in Filipino or English', () => {
  expect(pesoBillions(58_590_291_591, 'fil')).toBe('₱58.6 bilyon')
  expect(pesoBillions(356_994_340_208, 'en')).toBe('₱357 billion')
})
