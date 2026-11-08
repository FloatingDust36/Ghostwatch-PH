/**
 * Frame rate while dragging the map (A13 spec, quality criterion 13: ≥ 30 fps). Opt-in, because
 * timings depend on the machine: `PERF=1 pnpm test:e2e perf`.
 */
import { expect, test } from '@playwright/test'

test.skip(!process.env.PERF, 'set PERF=1 to run performance checks')

const CASES = [
  ['national view, hex-bins', '/map'],
  ['Luzon tilted, hex-bins', '/map?lat=15.2&lng=121.0&zoom=2&pitch=50&bearing=-10'],
  ['Metro Manila, single columns', '/map?lat=14.6&lng=121.0&zoom=9&pitch=55&bearing=-18'],
] as const

for (const [name, path] of CASES) {
  test(`stays smooth while dragging: ${name}`, async ({ page }) => {
    const started = Date.now()
    await page.goto(path)
    await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
    const loadMs = Date.now() - started
    await page.waitForTimeout(3000) // basemap tiles

    await page.evaluate(() => {
      const frames: number[] = []
      ;(window as unknown as { frames_: number[] }).frames_ = frames
      const tick = (t: number) => {
        frames.push(t)
        if (frames.length < 10_000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await page.mouse.move(640, 400)
    await page.mouse.down()
    for (let k = 0; k < 120; k++) await page.mouse.move(640 + Math.sin(k / 10) * 250, 400 + k)
    await page.mouse.up()

    const fps = await page.evaluate(() => {
      const frames = (window as unknown as { frames_: number[] }).frames_
      return frames.length / ((frames.at(-1)! - frames[0]) / 1000)
    })
    test.info().annotations.push({
      type: 'measured',
      description: `${Math.round(fps)} fps; usable map in ${loadMs} ms`,
    })
    expect(fps).toBeGreaterThanOrEqual(30)
    expect(loadMs).toBeLessThan(5000)
  })
}
