import { useEffect, useState } from 'react'

/**
 * Marks a scrolling box with where there is more to see (`data-above`, `data-below`), so that its
 * edge can fade there (styles/fade.module.css) instead of it showing a scrollbar. Returns the
 * box's ref.
 */
export function useFades() {
  const [box, setBox] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!box) return
    const look = () => {
      box.toggleAttribute('data-above', box.scrollTop > 1)
      box.toggleAttribute('data-below', box.scrollTop + box.clientHeight < box.scrollHeight - 1)
    }
    // What is in it grows too: a section opened, a picture loaded.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look)
    const watch = () => {
      sizes?.observe(box)
      for (const child of box.children) sizes?.observe(child)
      look()
    }
    watch()
    const added = new MutationObserver(watch)
    added.observe(box, { childList: true, subtree: true })
    box.addEventListener('scroll', look, { passive: true })
    return () => {
      sizes?.disconnect()
      added.disconnect()
      box.removeEventListener('scroll', look)
    }
  }, [box])
  return setBox
}
