import { describe, expect, it } from 'vitest'
import { hasRealData, realProject } from '../test/realData'
import { contractorName, NOT_RECORDED, pesoExact, pesoShort, statusText } from './record'

const award = async (id: string) => (await realProject(id)).project.award_amount

describe.skipIf(!hasRealData)('money, on real contract amounts', () => {
  it('shows the exact amount in pesos (22FC0015)', async () => {
    expect(pesoExact(await award('22FC0015'))).toBe('₱14,280,118.85')
  })

  it('shortens amounts for a glance', async () => {
    expect(pesoShort(await award('22FC0015'))).toBe('₱14.3M')
    expect(pesoShort(await award('16AC0057'))).toBe('₱868K')
    expect(pesoShort(await award('18B00075'))).toBe('₱2B')
  })

  it('never shows a missing amount as zero (15CN0118 has none)', async () => {
    expect(await award('15CN0118')).toBeNull()
    expect(pesoExact(await award('15CN0118'))).toBe(NOT_RECORDED)
    expect(pesoShort(await award('15CN0118'))).toBe(NOT_RECORDED)
  })
})

describe.skipIf(!hasRealData)('contractorName, on real contractors', () => {
  it('drops the trailing license number (22FC0015)', async () => {
    const { project } = await realProject('22FC0015')
    expect(contractorName(project.contractor_raw)).toBe('JAEJR ELECTRICAL, CONSTRUCTION & SUPPLY')
  })

  it('keeps parentheses that are part of the name (14K00302)', async () => {
    const { project } = await realProject('14K00302')
    expect(contractorName(project.contractor_raw)).toBe(
      'VICTORIANO C. LIM CONSTRUCTION CORPORATION (FORMERLY: VICTORIANO C. LIM CONSTRUCTION)',
    )
  })

  it('says when there is no contractor (15GM0115)', async () => {
    const { project } = await realProject('15GM0115')
    expect(contractorName(project.contractor_raw)).toBe(NOT_RECORDED)
  })
})

describe.skipIf(!hasRealData)('statusText, on real projects', () => {
  it('adds progress only while the work is going on', async () => {
    const going = (await realProject('17IH0122')).project
    expect(statusText(going.status, going.progress)).toBe('On-going · 45% done')
    const done = (await realProject('22FC0015')).project
    expect(statusText(done.status, done.progress)).toBe('Completed')
  })
})
