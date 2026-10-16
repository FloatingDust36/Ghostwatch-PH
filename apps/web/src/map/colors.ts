export type RGBA = [number, number, number, number]

export interface MapColors {
  bands: [RGBA, RGBA, RGBA]
  unscored: RGBA
  highlight: RGBA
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
    bands: [token('--b0'), token('--b1'), token('--b2')],
    unscored: token('--faint', 150),
    highlight: token('--accent'),
  }
}
