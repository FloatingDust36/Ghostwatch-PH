// What dev builds expose for tests (see src/map/ProjectMap.tsx).
interface Window {
  __ghostwatch?: {
    overlay: {
      pickObjects(area: { x: number; y: number; width: number; height: number }): unknown[]
      pickObject(point: { x: number; y: number; radius?: number }): unknown
    }
    readyAt?: number
  }
}
