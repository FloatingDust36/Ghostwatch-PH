export const WELCOME_STORAGE_KEY = 'gw-welcome'

/**
 * Show the welcome on a first visit only: not once it has been answered, and not when a shared
 * link already says where to look.
 */
export function shouldShowWelcome(linkHasView: boolean): boolean {
  if (linkHasView) return false
  try {
    return localStorage.getItem(WELCOME_STORAGE_KEY) !== 'done'
  } catch {
    return true // storage blocked: ask, and simply ask again next time
  }
}

export function markWelcomeDone(): void {
  try {
    localStorage.setItem(WELCOME_STORAGE_KEY, 'done')
  } catch {
    // Not remembered; the welcome shows again next visit.
  }
}
