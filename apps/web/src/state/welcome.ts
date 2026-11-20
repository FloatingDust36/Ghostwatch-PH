export const WELCOME_STORAGE_KEY = 'gw-welcome'

/**
 * Show the welcome on every visit (each new tab or window), once: not again once it has been
 * answered in this visit, and not when a shared link already says where to look. Remembered for
 * the visit only (sessionStorage), so a private window always asks.
 */
export function shouldShowWelcome(linkHasView: boolean): boolean {
  if (linkHasView) return false
  try {
    return sessionStorage.getItem(WELCOME_STORAGE_KEY) !== 'done'
  } catch {
    return true // storage blocked: ask, and simply ask again next time
  }
}

export function markWelcomeDone(): void {
  try {
    sessionStorage.setItem(WELCOME_STORAGE_KEY, 'done')
  } catch {
    // Not remembered; the welcome shows again next visit.
  }
}
