/**
 * "My reports": the tracking codes sent from this browser, kept only on this device. Nothing ties
 * them to a person; clearing the browser's data forgets them (the codes still work if saved).
 */
const KEY = 'gw-my-reports'

export interface MyReport {
  code: string
  sentAt: string
}

export function myReports(storage: Storage = localStorage): MyReport[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (r): r is MyReport => typeof r?.code === 'string' && typeof r?.sentAt === 'string',
    )
  } catch {
    return []
  }
}

/** Remember a code just sent, newest first. */
export function rememberReport(code: string, storage: Storage = localStorage): void {
  const list = [
    { code, sentAt: new Date().toISOString() },
    ...myReports(storage).filter((r) => r.code !== code),
  ]
  try {
    storage.setItem(KEY, JSON.stringify(list.slice(0, 50)))
  } catch {
    // Storage full or blocked: the code is still shown to save by hand.
  }
}

/** Take a code off the list: the reporter forgot it, or no report has it any more. */
export function forgetReport(code: string, storage: Storage = localStorage): MyReport[] {
  const key = code.trim().toUpperCase()
  const list = myReports(storage).filter((r) => r.code.toUpperCase() !== key)
  try {
    storage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Blocked storage: the list stays as it was.
  }
  return list
}
