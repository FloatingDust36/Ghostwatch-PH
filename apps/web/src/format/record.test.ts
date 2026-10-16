import { describe, expect, it } from 'vitest'
import { contractorName, NOT_RECORDED, pesoExact, pesoShort, statusText } from './record'

describe('money', () => {
  it('shows the exact amount in pesos', () => {
    expect(pesoExact(17382116.29)).toBe('₱17,382,116.29')
  })

  it('shortens amounts for a glance', () => {
    expect(pesoShort(17382116.29)).toBe('₱17.4M')
    expect(pesoShort(850000)).toBe('₱850K')
    expect(pesoShort(1_250_000_000)).toBe('₱1.3B')
    expect(pesoShort(2_000_000)).toBe('₱2M')
    expect(pesoShort(431)).toBe('₱431')
  })

  it('never shows a missing amount as zero', () => {
    expect(pesoExact(null)).toBe(NOT_RECORDED)
    expect(pesoShort(undefined)).toBe(NOT_RECORDED)
  })
})

describe('contractorName', () => {
  it('drops the trailing license number', () => {
    expect(contractorName('SILPEL BUILDERS (900565)')).toBe('SILPEL BUILDERS')
  })

  it('keeps parentheses that are part of the name', () => {
    expect(contractorName('ABC BUILDERS (FORMERLY: XYZ CORP.) (900123)')).toBe(
      'ABC BUILDERS (FORMERLY: XYZ CORP.)',
    )
  })

  it('says when there is no contractor', () => {
    expect(contractorName(null)).toBe(NOT_RECORDED)
  })
})

describe('statusText', () => {
  it('adds progress only while the work is going on', () => {
    expect(statusText('On-Going', 45.4)).toBe('On-going · 45% done')
    expect(statusText('Completed', 100)).toBe('Completed')
    expect(statusText(null, null)).toBe(NOT_RECORDED)
  })
})
