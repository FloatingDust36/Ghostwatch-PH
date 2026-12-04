/** Left, top, right, bottom, as fractions of the page's picture. */
export type Box = [number, number, number, number]

/** A line the OCR read, and where it is on the page. */
export interface PageLine {
  text: string
  box: Box
}

/**
 * A line's corners, as the OCR gives them, as a box on the page's own picture. The OCR turns a
 * page upright before reading it (`turned`: 0, 90, 180, or 270 degrees, as it reports it), and its
 * corners are pixels of that upright picture.
 */
export function onPage(
  corners: [number, number][],
  page: { width: number; height: number },
  turned: number,
): Box {
  const sideways = turned === 90 || turned === 270
  const width = sideways ? page.height : page.width
  const height = sideways ? page.width : page.height
  const points = corners.map(([x, y]) => {
    const across = x / width
    const down = y / height
    if (turned === 90) return [1 - down, across]
    if (turned === 180) return [1 - across, 1 - down]
    if (turned === 270) return [down, 1 - across]
    return [across, down]
  })
  const within = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 10_000) / 10_000
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(within) as Box
}
