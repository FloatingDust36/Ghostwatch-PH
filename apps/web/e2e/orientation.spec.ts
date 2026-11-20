import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/map?lat=14.8433&lng=120.8114&zoom=9&pitch=55&bearing=-18'

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

/** The center pin's place label. */
const pinLabel = (page: Page) =>
  page.getByRole('status', { name: 'Place at the center of the map' })

test('the pin names the place at the center of the map', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  // Central Malolos sits in a gap between the simplified borders: still land, still named.
  await expect(pinLabel(page)).toContainText('Malolos City, Bulacan', { timeout: 15_000 })
  await expect(pinLabel(page)).toContainText('Brgy.')
  await expect(pinLabel(page)).not.toContainText('coast')
})

test('zooming keeps the pin on the same spot', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect(pinLabel(page)).toContainText('Malolos City')
  await page.mouse.move(300, 250) // well away from the center
  await page.mouse.wheel(0, -400)
  await expect(page).not.toHaveURL(/zoom=9&/)
  await expect(page).toHaveURL(/lat=14\.8433&lng=120\.8114&/)
  await expect(pinLabel(page)).not.toBeEmpty() // the pin did not lift for a zoom
})

test('a scroll that stops between zoom steps settles on a whole one', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.mouse.move(640, 360)
  await page.mouse.wheel(0, -120) // a small nudge: less than a step
  // The link keeps two decimals of the real view, so "zoom=9&" means the map sits on the step.
  await expect(page).toHaveURL(/&zoom=\d+&/)
  await expect(page.getByTestId('zoom-level')).toHaveText(/^\d+$/)
})

test('the zoom bar shows the zoom and changes it', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const slider = page.getByRole('slider', { name: 'Zoom' })
  await expect(page.getByTestId('zoom-level')).toHaveText('9')
  await expect(slider).toHaveValue('9')

  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByTestId('zoom-level')).toHaveText('10')
  await expect(page).toHaveURL(/zoom=10&/)

  await slider.fill('4') // as if dragged there
  await expect(page.getByTestId('zoom-level')).toHaveText('4')
  await expect(page).toHaveURL(/lat=14\.8433&lng=120\.8114&zoom=4&/) // the center stays put
  await expect(pinLabel(page)).toHaveText(/Bulacan/) // the province level
})

test('the zoom bar lists every level, highlights the one the map is on, and carries the zoom on its knob', async ({
  page,
}) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const levels = page.getByTestId('zoom-levels').locator('li') // hidden from screen readers
  await expect(levels).toHaveText([
    'Barangay',
    'City or municipality',
    'Province',
    'Region',
    'Country',
  ])
  await expect(levels.nth(0)).toHaveAttribute('data-current', 'true')
  await expect(page.getByTestId('zoom-level')).toHaveText('9')
  await expect(page.getByRole('slider', { name: 'Zoom' })).toHaveAttribute(
    'aria-valuetext',
    'Zoom 9, barangay level',
  )
  // The number sits on the slider's own knob, wherever it is.
  const knobAt = async () => {
    const knob = await page.getByTestId('zoom-level').boundingBox()
    return knob!.y + knob!.height / 2
  }
  const at9 = await knobAt()
  await page.getByRole('slider', { name: 'Zoom' }).fill('5')
  await expect(page.getByTestId('zoom-level')).toHaveText('5')
  await expect(levels.nth(1)).toHaveAttribute('data-current', 'true')
  expect(await knobAt()).toBeGreaterThan(at9) // farther out is lower on the bar
})

for (const [width, height] of [
  [1920, 910],
  [390, 844],
]) {
  test(`zoom 0 is the whole country, and the lowest, at ${width}×${height}`, async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done'))
    await page.setViewportSize({ width, height })
    await page.goto('/map')
    await waitForMap(page)
    await expect(page.getByTestId('zoom-level')).toHaveText('0')
    await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
    // Try hard to zoom out further: the map itself must not move, not just the readout. Still the
    // opening view, the link stays bare.
    await page.mouse.move(width / 2, height / 2)
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 800)
    await page.waitForTimeout(800)
    await expect(page.getByTestId('zoom-level')).toHaveText('0')
    expect(new URL(page.url()).search).toBe('')
    const zoom = await page.evaluate(() => {
      type Zooms = { getZoom(): number; getMinZoom(): number }
      const map = (window.__ghostwatch!.overlay as unknown as { _map: Zooms })._map
      return { now: map.getZoom(), min: map.getMinZoom() }
    })
    expect(zoom.now).toBeCloseTo(zoom.min, 3)
    // Batanes (north) to Tawi-Tawi (south), Palawan (west) to Samar (east) all on screen.
    const corners = await page.evaluate(() => {
      // The map isn't exposed; deck.gl's overlay keeps a handle on it.
      type Projects = { project(at: number[]): { x: number; y: number } }
      const map = (window.__ghostwatch!.overlay as unknown as { _map: Projects })._map
      return [
        [121.9, 20.8],
        [119.9, 4.8],
        [117.2, 8.5],
        [125.7, 11.5],
      ].map(([lng, lat]) => map.project([lng, lat]))
    })
    for (const { x, y } of corners) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(width)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(height)
    }
  })
}

test('zoom 15 is the closest', async ({ page }) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=14&pitch=55&bearing=-18')
  await waitForMap(page)
  await page.mouse.move(640, 360)
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -800)
  await page.waitForTimeout(800)
  await expect(page.getByTestId('zoom-level')).toHaveText('15')
  await expect(page).toHaveURL(/zoom=15&/)
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
})

test('dragging lifts the pin and hides the name until it lands', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect(pinLabel(page)).not.toBeEmpty()
  await page.mouse.move(640, 500)
  await page.mouse.down()
  await page.mouse.move(700, 450, { steps: 6 })
  await expect(pinLabel(page)).toBeHidden() // emptied and hidden while lifted
  await page.mouse.up()
  await expect(pinLabel(page)).toBeVisible()
  await expect(pinLabel(page)).not.toBeEmpty()
})

test('the compass faces north and flattens the map', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.getByRole('button', { name: /click to reset north/ }).click()
  await expect(page).toHaveURL(/pitch=0&bearing=0/)
})

test('my location moves the map to where you are', async ({ browser }) => {
  const context = await browser.newContext({
    geolocation: { latitude: 14.6091, longitude: 121.0223 }, // Manila
    permissions: ['geolocation'],
  })
  const page = await context.newPage()
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.getByRole('button', { name: 'Show my location' }).click()
  await expect(page).toHaveURL(/lat=14\.6\d*&lng=121\.0[12]/, { timeout: 15_000 })
  await expect(page.getByRole('img', { name: 'Your location' })).toBeVisible()

  await page.getByRole('button', { name: 'Stop showing my location' }).click()
  await expect(page.getByRole('img', { name: 'Your location' })).toHaveCount(0)
  await context.close()
})

test('a refused location permission is explained', async ({ browser }) => {
  const context = await browser.newContext({ permissions: [] }) // the browser refuses
  const page = await context.newPage()
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.getByRole('button', { name: 'Show my location' }).click()
  await expect(page.getByText(/Location is turned off for this site/)).toBeVisible()
  await context.close()
})

test('a location outside the Philippines is explained', async ({ browser }) => {
  const context = await browser.newContext({
    geolocation: { latitude: 35.68, longitude: 139.76 }, // Tokyo
    permissions: ['geolocation'],
  })
  const page = await context.newPage()
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.getByRole('button', { name: 'Show my location' }).click()
  await expect(page.getByText(/outside the Philippines/)).toBeVisible()
  await expect(page).toHaveURL(/lat=14\.8433/)
  await context.close()
})
