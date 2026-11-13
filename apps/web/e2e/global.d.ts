// What dev builds expose for tests (see src/map/ProjectMap.tsx).
interface Window {
  __ghostwatch?: {
    overlay: {
      pickObjects(area: {
        x: number
        y: number
        width: number
        height: number
        layerIds?: string[]
      }): unknown[]
      pickObject(point: { x: number; y: number; radius?: number }): unknown
    }
    readyAt?: number
    /** The place whose border is drawn in focus (index into places.json or barangays.json). */
    focused?: { kind: 'region' | 'province' | 'municipality' | 'barangay'; index: number } | null
    /** Carry out one of Ghost's actions (src/ghost/actions.ts). */
    ghost?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>
  }
}
