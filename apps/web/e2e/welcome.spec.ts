import { expect, test, type Page } from '@playwright/test'

const welcome = (page: Page) => page.getByRole('dialog', { name: 'Where do you live?' })

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

test('a first visit asks where you live, then flies to the city or municipality you pick', async ({
  page,
}) => {
  await page.goto('/map')
  await waitForMap(page)
  await expect(welcome(page)).toBeVisible()

  await page.getByRole('combobox', { name: 'Search your city or municipality' }).fill('malolos')
  await page.getByRole('option', { name: /Malolos City/ }).click()
  await expect(welcome(page)).toBeHidden()
  await expect(page).toHaveURL(/lat=14\.8\d*&lng=120\.8\d*&zoom=[5-9]/, { timeout: 15_000 })
  await expect(page.getByRole('status', { name: 'Place at the center of the map' })).toContainText(
    'Malolos City',
  )

  await page.goto('/map') // not asked again in the same visit
  await waitForMap(page)
  await expect(welcome(page)).toBeHidden()

  const next = await page.context().newPage() // a new visit (a new tab) asks again
  await next.goto('/map')
  await waitForMap(next)
  await expect(welcome(next)).toBeVisible()
})

test('a city picked before the map finishes loading stays picked', async ({ page }) => {
  // A slow connection: the basemap style arrives after the city is chosen.
  await page.route('**/map-styles/*.json', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000))
    await route.continue()
  })
  await page.goto('/map')
  await page.getByRole('combobox', { name: 'Search your city or municipality' }).fill('malolos')
  await page.getByRole('option', { name: /Malolos City/ }).click()
  await expect(page).toHaveURL(/lat=14\.8\d*&lng=120\.8\d*/, { timeout: 15_000 })
  await page.waitForTimeout(3000) // past the moment the style loads
  await expect(page).toHaveURL(/lat=14\.8\d*&lng=120\.8\d*/)
})

test('skipping shows the whole country', async ({ page }) => {
  await page.goto('/map')
  await waitForMap(page)
  await page.getByRole('button', { name: 'Skip and show the whole country' }).click()
  await expect(welcome(page)).toBeHidden()
  await expect(page.getByTestId('area-summary')).toContainText('Philippines')
})

test('a shared link goes straight to its view', async ({ page }) => {
  await page.goto('/map?lat=14.835&lng=120.815&zoom=8&pitch=55&bearing=-18')
  await waitForMap(page)
  await expect(welcome(page)).toBeHidden()
})

test('"Use my location" lands on your barangay, as a search for it would', async ({ browser }) => {
  const context = await browser.newContext({
    geolocation: { latitude: 14.6091, longitude: 121.0223 }, // Manila
    permissions: ['geolocation'],
  })
  const page = await context.newPage()
  await page.goto('/map')
  await waitForMap(page)
  await page.getByRole('button', { name: 'Use my location' }).click()
  await expect(welcome(page)).toBeHidden()
  // Fitted to the barangay and tilted like any place you search (view.ts PLACE_TILT).
  await expect(page).toHaveURL(/lat=14\.6\d*&lng=121\.0[12]\d*&zoom=\d+&pitch=55&bearing=-18/, {
    timeout: 15_000,
  })
  await expect(page.getByText(/^Brgy\. /).first()).toBeVisible()
  await expect(page.getByRole('img', { name: 'Your location' })).toBeVisible()
  await context.close()
})

test('a refused location keeps the welcome open with an explanation', async ({ browser }) => {
  const context = await browser.newContext({ permissions: [] })
  const page = await context.newPage()
  await page.goto('/map')
  await waitForMap(page)
  await page.getByRole('button', { name: 'Use my location' }).click()
  await expect(welcome(page).getByRole('alert')).toContainText('turned off for this site')
  await expect(
    page.getByRole('combobox', { name: 'Search your city or municipality' }),
  ).toBeVisible()
  await context.close()
})
