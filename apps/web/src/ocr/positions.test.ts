import { describe, expect, it } from 'vitest'
import { onPage } from './positions'

/** A page 200 wide and 100 tall, with a line near its top left: 20–60 across, 10–20 down. */
const page = { width: 200, height: 100 }
const there = [0.1, 0.1, 0.3, 0.2]

/** The corners the OCR reports for that line after turning the page by `360 - turned` degrees
 *  clockwise, as the library does. */
function seen(turned: number): [number, number][] {
  const corners: [number, number][] = [
    [20, 10],
    [60, 10],
    [60, 20],
    [20, 20],
  ]
  return corners.map(([x, y]) => {
    if (turned === 270) return [page.height - y, x]
    if (turned === 180) return [page.width - x, page.height - y]
    if (turned === 90) return [y, page.width - x]
    return [x, y]
  })
}

describe('onPage', () => {
  it.each([0, 90, 180, 270])(
    'finds the line on the page it was read turned %i degrees',
    (turned) => {
      expect(onPage(seen(turned), page, turned)).toEqual(there)
    },
  )

  it('keeps a box inside the page', () => {
    expect(
      onPage(
        [
          [-4, 50],
          [220, 90],
        ],
        page,
        0,
      ),
    ).toEqual([0, 0.5, 1, 0.9])
  })
})
