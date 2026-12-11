import { describe, expect, it } from 'vitest'
import { readableDescription, shortDescription } from './description'

describe('a description as a title', () => {
  it('turns capitals into Title Case, keeping small words small', () => {
    expect(
      readableDescription(
        'ENSURE SAFE AND RELIABLE NATIONAL ROAD SYSTEM, ASSET PRESERVATION PROGRAM, PREVENTIVE MAINTENANCE – SECONDARY ROADS, CEBU-BALAMBAN',
      ),
    ).toBe(
      'Ensure Safe and Reliable National Road System, Asset Preservation Program, Preventive Maintenance – Secondary Roads, Cebu-Balamban',
    )
  })

  it('keeps roman numerals, brackets, and abbreviations', () => {
    expect(
      readableDescription(
        'CONSTRUCTION OF MULTI-PURPOSE BUILDING AT VICENTE SOTTO MEMORIAL MEDICAL CENTER (PHASE 2), BRGY. SAMBAG II, CEBU CITY',
      ),
    ).toBe(
      'Construction of Multi-Purpose Building at Vicente Sotto Memorial Medical Center (Phase 2), Brgy. Sambag II, Cebu City',
    )
  })

  it('keeps acronyms and codes with digits', () => {
    expect(
      readableDescription(
        'CONSTRUCTION OF THREE (3) UNITS-4STY-8CL, DPWH-DEPED STD. SCHOOL BUILDING',
      ),
    ).toBe('Construction of Three (3) Units-4STY-8CL, DPWH-DepEd Std. School Building')
    expect(readableDescription('REPAIR OF 2ND AND 3RD FLOOR, TOLEDO NHS')).toBe(
      'Repair of 2nd and 3rd Floor, Toledo NHS',
    )
  })

  it('keeps DPWH program names and "and/or" as they read', () => {
    expect(
      readableDescription(
        'CSSP, SUSTAINABLE INFRASTRUCTURE PROJECTS ALLEVIATING GAPS (SIPAG) - ACCESS ROADS AND/OR BRIDGES',
      ),
    ).toBe(
      'CSSP, Sustainable Infrastructure Projects Alleviating Gaps (SIPAG) - Access Roads and/or Bridges',
    )
  })

  it('capitalizes a small word that starts a phrase', () => {
    expect(readableDescription('ROAD WIDENING: THE LOWER SECTION')).toBe(
      'Road Widening: The Lower Section',
    )
  })

  it('leaves a description that already has lower-case letters as written', () => {
    expect(readableDescription('Rehabilitation of the Cebu South Road')).toBe(
      'Rehabilitation of the Cebu South Road',
    )
  })
})

describe('a short description', () => {
  it('is cut after a whole word, without a dangling comma, with an ellipsis', () => {
    const text =
      'REPAIR / REHABILITATION / RECONSTRUCTION OF NATIONAL ROADS AND BRIDGES, FLOOD CONTROL, OTHER PUBLIC WORKS AND UTILITIES'
    const short = shortDescription(text, 60)
    expect(short.endsWith('…')).toBe(true)
    expect(short.length).toBeLessThanOrEqual(61)
    expect(short).not.toMatch(/[ ,/]…$/)
    expect(short.startsWith('Repair / Rehabilitation / Reconstruction')).toBe(true)
  })

  it('drops DPWH’s own cut-off marks and keeps a short one whole', () => {
    expect(shortDescription('SMALL ROAD REPAIR ...')).toBe('Small Road Repair')
  })
})
