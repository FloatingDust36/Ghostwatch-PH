import logoUrl from '../assets/logo.png'

/**
 * The GhostWatch icon, a square with rounded corners (its picture is full-bleed). Decorative by
 * default: the wordmark next to it carries the name.
 */
export function Logo({ size, label }: { size: number; label?: string }) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      alt={label ?? ''}
      aria-hidden={label ? undefined : true}
      draggable={false}
      style={{ borderRadius: '22%' }}
    />
  )
}
