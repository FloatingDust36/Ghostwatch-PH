import { describe, expect, it } from 'vitest'
import { hexToRgba } from './colors'

describe('hexToRgba', () => {
  it('reads six- and three-digit hex colors', () => {
    expect(hexToRgba('#1d4ea3')).toEqual([29, 78, 163, 255])
    expect(hexToRgba(' #fff ')).toEqual([255, 255, 255, 255])
  })

  it('takes an alpha', () => {
    expect(hexToRgba('#000000', 150)).toEqual([0, 0, 0, 150])
  })

  it('rejects anything else, rather than drawing a wrong color', () => {
    expect(() => hexToRgba('')).toThrow()
    expect(() => hexToRgba('rgb(0,0,0)')).toThrow()
  })
})
