export type RGBA = [number, number, number, number]

export interface MapColors {
  /** A project's band (ADR 0041): nothing unusual, worth a closer look. */
  bands: [RGBA, RGBA]
  /** A grouped area compared with the country: usual, higher, much higher (ADR 0040). */
  areas: [RGBA, RGBA, RGBA]
  highlight: RGBA
  /** The place in focus: its border, and the veil over everything outside it (a CSS color). */
  focusBorder: RGBA
  focusVeil: string
  focusVeilOpacity: number
  /** The lines between places at the level the map is on. */
  borderLine: RGBA
  /** The places' names, and the halo that keeps them readable over columns. */
  labelText: RGBA
  labelHalo: RGBA
  /** The mark on a project with published citizen reports: its disc, and its ring and count. */
  markFill: RGBA
  markInk: RGBA
}

export function hexToRgba(hex: string, alpha = 255): RGBA {
  const value = hex.trim().replace('#', '')
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value
  if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`Not a hex color: ${hex}`)
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).concat(alpha) as RGBA
}

/**
 * The map's colors, read from the design tokens of the theme currently applied to the page.
 * `theme` names which one that is; it changes nothing here but makes callers re-read on a switch.
 */
export function readMapColors(
  _theme?: string,
  root: Element = document.documentElement,
): MapColors {
  const css = getComputedStyle(root)
  const token = (name: string, alpha?: number) => hexToRgba(css.getPropertyValue(name), alpha)
  return {
    bands: [token('--b0'), token('--b2')],
    areas: [token('--b0'), token('--b1'), token('--b2')],
    highlight: token('--b-hover'),
    focusBorder: token('--accent', 230),
    focusVeil: css.getPropertyValue('--veil').trim(),
    focusVeilOpacity: Number(css.getPropertyValue('--veil-opacity')) || 0.8,
    borderLine: token('--text', 115), // 45%
    labelText: token('--text'),
    labelHalo: token('--surface', 235),
    markFill: token('--surface'),
    markInk: token('--accent'),
  }
}
