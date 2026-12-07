import { describe, expect, it } from 'vitest'
import { RED_FLAG_CODES } from '../data'
import { hasRealData, realProject } from '../test/realData'
import { documentName, explainRedFlags, RED_FLAG_CHECKS, RED_FLAG_LABELS } from './redFlags'
import { shortDate } from './timeline'

const titles = async (contractId: string) =>
  explainRedFlags((await realProject(contractId)).project).map((t) => t.title)

describe.skipIf(!hasRealData)('explainRedFlags, on real projects', () => {
  it('says a record lists no components (24A00297)', async () => {
    expect(await titles('24A00297')).toEqual([
      'The budget is recorded as ₱0',
      'The record lists no components',
    ])
  })

  it('counts components without coordinates (15AD0157, one of one)', async () => {
    expect(await titles('15AD0157')).toEqual([
      'DPWH’s record leaves 2 fields empty: advertisement, dateOfAward',
      'Its component has no coordinates',
    ])
  })

  it('groups the same gap across components (15BD0114: 12 of 28)', async () => {
    const { project } = await realProject('15BD0114')
    const texts = explainRedFlags(project)
    expect(texts.map((t) => t.title)).toEqual([
      'DPWH’s record leaves 5 fields empty: advertisement, contractAgreement, dateOfAward, noticeOfAward, noticeToProceed',
      '12 of 28 components have no coordinates',
      '12 of 28 components leave the province blank',
      '12 of 28 components leave the region blank',
    ])
    expect(texts[1].components).toEqual([17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28])
  })

  it('names the province and region the coordinates are in (24MC0100)', async () => {
    const { project } = await realProject('24MC0100')
    const texts = explainRedFlags(project)
    expect(texts.map((t) => t.title)).toEqual([
      'Only one company bid for this contract',
      'Awarded at ₱2,885,000.01 against a ceiling of ₱2,895,000.00',
      '3 of 12 components are labelled CAPIZ, but their coordinates are in Cotabato',
      '3 of 12 components are labelled Region VI, but their coordinates are in Region XII (SOCCSKSARGEN)',
    ])
    expect(texts[2].components).toEqual([6, 7, 8])
    expect(texts[3].detail).toContain('names one region')
  })

  it('says how far out at sea, and where it is counted (22FC0015)', async () => {
    const { project } = await realProject('22FC0015')
    const [text] = explainRedFlags(project)
    expect(text.title).toBe('Its component is pinned 280 km out at sea')
    expect(text.detail).toContain('counted in CAMARINES NORTE')
  })

  it('reads stand-in dates as 1 January 1900, field by field (15Z00033)', async () => {
    expect(await titles('15Z00033')).toEqual([
      'Only one company bid for this contract',
      'DPWH’s record leaves 3 fields empty: advertisement, contractAgreement, dateOfAward',
      'The advertisement date is recorded as 1 January 1900',
      'The bid deadline is recorded as 1 January 1900',
    ])
  })

  it('compares the two dates that disagree (15GI0061, 23MD0026)', async () => {
    expect((await titles('15GI0061'))[0]).toBe(
      `Marked complete on ${shortDate('2016-06-19')}, before work started on ${shortDate('2018-02-10')}`,
    )
    expect((await titles('23MD0026'))[0]).toBe(
      `Awarded on ${shortDate('2023-02-02')}, before it was advertised on ${shortDate('2023-09-25')}`,
    )
  })

  it('says nothing for a project with no red flags (19C00039)', async () => {
    const { project } = await realProject('19C00039')
    expect(project.red_flags).toEqual([])
    expect(explainRedFlags(project)).toEqual([])
  })

  it('never says or implies wrongdoing', async () => {
    const ids = ['24A00297', '15BD0114', '24MC0100', '22FC0015', '15Z00033', '15GI0061', '23MD0026']
    for (const id of ids) {
      for (const text of explainRedFlags((await realProject(id)).project)) {
        expect(`${text.title} ${text.detail}`).not.toMatch(/fraud|corrupt|ghost|stole|fake/i)
      }
    }
  })
})

describe('red flag names', () => {
  it('has a short name for every code', () => {
    for (const code of RED_FLAG_CODES) expect(RED_FLAG_LABELS[code]).toBeTruthy()
  })

  it('says what every code checks', () => {
    for (const code of RED_FLAG_CODES) expect(RED_FLAG_CHECKS[code]).toMatch(/.$/)
  })

  it('names the documents', () => {
    expect(documentName('notice_of_award')).toBe('notice of award')
  })
})
