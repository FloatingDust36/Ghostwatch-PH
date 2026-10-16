import { useCallback, useEffect, useState } from 'react'
import {
  applyTheme,
  readStoredTheme,
  resolveTheme,
  storeTheme,
  systemPrefersDark,
  type Theme,
} from './theme'

/**
 * The current theme. The `data-theme` attribute changes in the same moment as the state, so
 * anything that reads the CSS tokens while rendering (like the map's colors) sees the new theme.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(() => {
    const initial = resolveTheme(readStoredTheme(), systemPrefersDark())
    applyTheme(initial)
    return initial
  })

  // Until the person picks a theme, keep following the system setting as it changes.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!query) return
    const follow = () => {
      if (readStoredTheme() !== null) return
      const next = query.matches ? 'dark' : 'light'
      applyTheme(next)
      setTheme(next)
    }
    query.addEventListener('change', follow)
    return () => query.removeEventListener('change', follow)
  }, [])

  const toggle = useCallback(() => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    storeTheme(next)
    setTheme(next)
  }, [])

  return { theme, toggle }
}
