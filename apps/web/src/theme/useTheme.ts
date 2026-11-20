import { useCallback, useState } from 'react'
import { applyTheme, readStoredTheme, resolveTheme, storeTheme, type Theme } from './theme'

/**
 * The current theme. The `data-theme` attribute changes in the same moment as the state, so
 * anything that reads the CSS tokens while rendering (like the map's colors) sees the new theme.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(() => {
    const initial = resolveTheme(readStoredTheme())
    applyTheme(initial)
    return initial
  })

  const toggle = useCallback(() => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    storeTheme(next)
    setTheme(next)
  }, [])

  return { theme, toggle }
}
