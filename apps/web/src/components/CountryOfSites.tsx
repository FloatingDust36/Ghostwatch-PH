import { useEffect, useRef, useState } from 'react'
import { NO_PIN, type Projects, type Sites } from '../data'
import styles from './CountryOfSites.module.css'

/**
 * The Philippines drawn from the records (ADR 0039): every project site with coordinates as a
 * point in sea blue, the sites of projects with a red flag in sun gold. Colors come from the
 * theme's tokens, so it redraws when the theme changes.
 */

// The country's frame, and the east–west squeeze of degrees at its middle latitude.
const WEST = 116.8
const EAST = 127.0
const SOUTH = 4.5
const NORTH = 19.0
const SQUEEZE = Math.cos((12.5 * Math.PI) / 180)
export const COUNTRY_ASPECT = ((EAST - WEST) * SQUEEZE) / (NORTH - SOUTH)

export function CountryOfSites({
  sites,
  projects,
  theme,
  label,
}: {
  sites: Sites
  projects: Projects
  theme: string
  label: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1
      const { width, height } = el.getBoundingClientRect()
      el.width = Math.round(width * ratio)
      el.height = Math.round(height * ratio)
      const css = getComputedStyle(el)
      const sea = css.getPropertyValue('--accent').trim() || '#1d4ea3'
      const sun = css.getPropertyValue('--sun').trim() || '#f2b705'
      const dark = theme === 'dark'
      // Fit the frame inside the canvas, centred.
      const scale = Math.min(el.width / ((EAST - WEST) * SQUEEZE), el.height / (NORTH - SOUTH))
      const left = (el.width - (EAST - WEST) * SQUEEZE * scale) / 2
      const top = (el.height - (NORTH - SOUTH) * scale) / 2
      const x = (lng: number) => left + (lng - WEST) * SQUEEZE * scale
      const y = (lat: number) => top + (NORTH - lat) * scale

      ctx.clearRect(0, 0, el.width, el.height)
      // Points shrink with a smaller drawing (a phone), so the country doesn't clog.
      const dot = Math.max(1, ratio * Math.min(1.2, width / 420))
      const flagged: number[] = []
      ctx.fillStyle = sea
      ctx.globalAlpha = dark ? 0.45 : 0.55
      for (let i = 0; i < sites.count; i++) {
        if (sites.water[i] === NO_PIN) continue
        const lng = sites.lng[i]!
        const lat = sites.lat[i]!
        if (lng < WEST || lng > EAST || lat < SOUTH || lat > NORTH) continue
        if (projects.redFlags[sites.project[i]!]) flagged.push(i)
        else ctx.fillRect(x(lng) - dot / 2, y(lat) - dot / 2, dot, dot)
      }
      // Red-flagged sites on top, the same size as the rest, so the gold is as common as they are.
      ctx.fillStyle = sun
      ctx.globalAlpha = dark ? 0.8 : 0.7
      for (const i of flagged) {
        ctx.fillRect(x(sites.lng[i]!) - dot / 2, y(sites.lat[i]!) - dot / 2, dot, dot)
      }
      ctx.globalAlpha = 1
      setDrawn(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [sites, projects, theme])

  return (
    <canvas
      ref={canvas}
      className={styles.country}
      data-drawn={drawn}
      role="img"
      aria-label={label}
      style={{ aspectRatio: COUNTRY_ASPECT }}
    />
  )
}
