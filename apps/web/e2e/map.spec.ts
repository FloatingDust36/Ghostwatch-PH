import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/?lat=14.835&lng=120.815&zoom=8&pitch=55&bearing=-18'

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
  await page.goto('/')
  await waitForMap(page)
  await expect(page.getByText('Mock data')).toHaveCount(0)
  await expect(page.getByLabel('Map legend')).toContainText('Nearby projects are grouped')
  await expect(page.getByLabel('Map legend')).toContainText(
    '33,674 projects have no coordinates and aren’t pinned on the map.',
  )
})

test('the map opens flat and north up, and the link stays bare until it moves', async ({
  page,
}) => {
  await page.goto('/')
  await waitForMap(page)
  await page.waitForTimeout(500) // the first view has been reported by now
  expect(new URL(page.url()).search).toBe('')
  await page.getByRole('button', { name: 'Zoom in' }).click() // zooming keeps the angle
  await expect(page).toHaveURL(/zoom=1&pitch=0&bearing=0/)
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
  await page.goto('/?zoom=banana&lat=999&project=%3Cscript%3E')
  await waitForMap(page)
  await expect(page.getByLabel('Map legend')).toBeVisible()
})

test('a failed data load can be retried', async ({ page }) => {
  await page.route('**/data/latest/manifest.json', (route) => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('The map data couldn’t load')

  await page.unroute('**/data/latest/manifest.json')
  await page.getByRole('button', { name: 'Try again' }).click()
  await waitForMap(page)
  await expect(page.getByLabel('Map legend')).toBeVisible()
})
