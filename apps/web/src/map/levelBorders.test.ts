import { describe, expect, it } from 'vitest'
import type { Lines } from '../data'
import { bordersInView } from './levelBorders'

const line = (lng: number, lat: number): Lines[number] => [
  [lng, lat],
  [lng + 0.001, lat],
]

describe('bordersInView', () => {
  const borders = {
    region: [line(121, 14), line(125, 8)],
    barangay: [line(120.81, 14.84), line(120.82, 14.85), line(124, 10)],
  }

  it('draws a small level whole', () => {
    expect(bordersInView(borders, 'region', [121, 14])).toEqual([
      { id: 'borders-region', lines: borders.region },
    ])
  })

  it('draws only the squares of a big level near the center', () => {
    const chunks = bordersInView(borders, 'barangay', [120.81, 14.84])
    const drawn = chunks.flatMap((chunk) => chunk.lines)
    expect(drawn).toContain(borders.barangay[0])
    expect(drawn).toContain(borders.barangay[1])
    expect(drawn).not.toContain(borders.barangay[2]) // far away, in Cebu
    expect(new Set(chunks.map((chunk) => chunk.id)).size).toBe(chunks.length) // stable, unique ids
  })

  it('draws nothing at the country level, or for a level not loaded yet', () => {
    expect(bordersInView(borders, 'country', [121, 14])).toEqual([])
    expect(bordersInView(borders, 'province', [121, 14])).toEqual([])
  })
})
