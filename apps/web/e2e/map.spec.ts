import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/map?lat=14.835&lng=120.815&zoom=8&pitch=55&bearing=-18'

// A returning visitor: the welcome has been answered (it has its own tests).
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

/** How many project columns deck.gl can pick on screen right now. */
function visibleColumns(page: Page) {
  return page.evaluate(() => {
    const overlay = window.__ghostwatch!.overlay
    return overlay.pickObjects({ x: 0, y: 0, width: innerWidth, height: innerHeight }).length
  })
}

test('the national map loads the real data', async ({ page }) => {
  await page.goto('/map')
  await waitForMap(page)
  await expect(page.getByText('Mock data')).toHaveCount(0)
  await expect(page.getByLabel('Map legend')).toContainText(
    'Places compared with the whole country',
  )
  await expect(page.getByLabel('Map legend')).toContainText(
    '33,674 projects have no coordinates and aren’t pinned on the map.',
  )
})

test('the map opens flat and north up, and the link stays bare until it moves', async ({
  page,
}) => {
  await page.goto('/map')
  await waitForMap(page)
  await page.waitForTimeout(500) // the first view has been reported by now
  expect(new URL(page.url()).search).toBe('')
  await page.getByRole('button', { name: 'Zoom in' }).click() // zooming keeps the angle
  await expect(page).toHaveURL(/zoom=1&pitch=0&bearing=0/)
})

test('a hex-bin is the same wherever the map is, at the same zoom', async ({ page }) => {
  // Two views at zoom 5 a little apart, centered on Bacoor City and on Imus City.
  const spots = [
    [120.94, 14.42],
    [120.97, 14.36],
    [121.0, 14.45],
    [120.92, 14.31],
    [121.03, 14.38],
  ]
  const hexesAt = async (url: string) => {
    await page.goto(url)
    await waitForMap(page)
    await page.waitForTimeout(500) // the hex-bins near the new center are grouped
    return page.evaluate((spots) => {
      const overlay = window.__ghostwatch!.overlay
      // The map isn't exposed; deck.gl's overlay keeps a handle on it.
      type Projects = { project(at: number[]): { x: number; y: number } }
      const map = (overlay as unknown as { _map: Projects })._map
      return spots.map((spot) => {
        const { x, y } = map.project(spot)
        const hex = overlay.pickObject({ x, y }) as {
          object: { position: number[]; count: number; colorValue: number; elevationValue: number }
        } | null
        if (!hex) return null
        const { position, count, colorValue, elevationValue } = hex.object
        return { position: position.map((v) => v.toFixed(5)), count, colorValue, elevationValue }
      })
    }, spots)
  }
  const bacoor = await hexesAt('/map?lat=14.39811&lng=120.9882&zoom=5&pitch=0&bearing=0')
  const imus = await hexesAt('/map?lat=14.3898&lng=120.95733&zoom=5&pitch=0&bearing=0')
  // A spot can fall in the thin gap between hex-bins (they cover 88% of their cell) in one view.
  const both = spots.flatMap((_, i) => (bacoor[i] && imus[i] ? [i] : []))
  expect(both.length).toBeGreaterThan(2)
  for (const i of both) expect(imus[i]).toEqual(bacoor[i])
})

test('columns stay after switching the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect.poll(() => visibleColumns(page)).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForTimeout(1500) // let the new basemap style load
  await expect.poll(() => visibleColumns(page)).toBeGreaterThan(0)
})

test('a shared link reopens the same view', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect(page.getByLabel('Map legend')).toContainText('Each kind of red flag')
  await expect(page).toHaveURL(/lat=14\.835/)
})

test('moving the map updates the link', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.mouse.move(640, 400)
  await page.mouse.down()
  await page.mouse.move(400, 300, { steps: 8 })
  await page.mouse.up()
  await expect(page).not.toHaveURL(/lng=120\.815&/)
  await expect(page).toHaveURL(/lat=[\d.]+&lng=[\d.]+&zoom=8&/)
})

test('a broken link still opens the map', async ({ page }) => {
  await page.goto('/map?zoom=banana&lat=999&project=%3Cscript%3E')
  await waitForMap(page)
  await expect(page.getByLabel('Map legend')).toBeVisible()
})

test('a failed data load can be retried', async ({ page }) => {
  await page.route('**/data/latest/manifest.json', (route) => route.fulfill({ status: 503 }))
  await page.goto('/map')
  await expect(page.getByRole('alert')).toContainText('The map data couldn’t load')

  await page.unroute('**/data/latest/manifest.json')
  await page.getByRole('button', { name: 'Try again' }).click()
  await waitForMap(page)
  await expect(page.getByLabel('Map legend')).toBeVisible()
})

test('the place card’s "Report what you see here" opens the form on that place', async ({
  page,
}) => {
  await page.goto('/map?lat=11.00353&lng=123.93885&zoom=8&pitch=55&bearing=-18') // San Remigio
  await waitForMap(page)
  await page.getByRole('button', { name: 'Report what you see here' }).click()
  // The place by its PSA code, so the form can outline it.
  await expect(page).toHaveURL(/\/report\?lat=11\.0\d*&lng=123\.9\d*&place=0702243014/)
  await expect(
    page.getByText('In Brgy. Lambusan. Move the map until the pin is on the spot.'),
  ).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('San Remigio, Cebu')).toBeVisible() // named on the pin
})
