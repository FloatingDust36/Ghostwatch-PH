/** How official record values read on screen. Missing values are "Not recorded", never blank. */

export const NOT_RECORDED = 'Not recorded'

const pesos = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 2,
})

/** "₱17,382,116.29": the exact amount, as in the record. */
export function pesoExact(amount: number | null | undefined): string {
  return amount == null ? NOT_RECORDED : pesos.format(amount)
}

/** "₱17.4M", "₱850K": short enough for a glance; the exact amount goes in a tooltip. */
export function pesoShort(amount: number | null | undefined): string {
  if (amount == null) return NOT_RECORDED
  const units: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ]
  for (const [size, suffix] of units) {
    if (Math.abs(amount) >= size) {
      const value = amount / size
      return `₱${value.toFixed(value >= 100 ? 0 : 1).replace(/\.0$/, '')}${suffix}`
    }
  }
  return `₱${Math.round(amount)}`
}

/** "SILPEL BUILDERS (900565)" -> "SILPEL BUILDERS": the trailing number is the license ID. */
export function contractorName(raw: string | null | undefined): string {
  if (!raw) return NOT_RECORDED
  return raw.replace(/\s*\(\d+\)\s*$/, '')
}

/** "On-going · 45% done"; finished and not-started projects need no percentage. */
export function statusText(status: string | null | undefined, progress: number | null): string {
  if (!status) return NOT_RECORDED
  const label = status === 'On-Going' ? 'On-going' : status
  if (status === 'On-Going' && progress != null) return `${label} · ${Math.round(progress)}% done`
  return label
}
