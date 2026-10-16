import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/?lat=14.8433&lng=120.8114&zoom=13.5&pitch=55&bearing=-18'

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
  await expect(page).not.toHaveURL(/zoom=13\.5&/)
  await expect(page).toHaveURL(/lat=14\.8433&lng=120\.8114&/)
  await expect(pinLabel(page)).not.toBeEmpty() // the pin did not lift for a zoom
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
