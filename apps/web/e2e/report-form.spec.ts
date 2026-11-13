import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

// The report form without sending (no API needed): its map is the main map, a project is chosen
// by search and let go, and photos are added and removed.

const PHOTO = fileURLToPath(new URL('../public/apple-touch-icon.png', import.meta.url))

async function waitForMap(page: import('@playwright/test').Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

test('a project is chosen by searching its contract ID, and can be let go', async ({ page }) => {
  await page.goto('/report')
  await waitForMap(page)
  await page
    .getByRole('combobox', { name: 'Search places, contract IDs, and projects' })
    .fill('17DE0045')
  await page.getByRole('option', { name: /17DE0045/ }).click()
  const chosen = page.getByTestId('report-project')
  await expect(chosen).toContainText('17DE0045')
  await page.getByRole('button', { name: 'Not this project' }).click()
  await expect(chosen).toBeHidden()
  await expect(
    page.getByText('Tap its column on the map, or search for it. Not sure? Leave it empty.'),
  ).toBeVisible()
})

test('a project card’s link starts on that project, its column chosen', async ({ page }) => {
  await page.goto('/report?project=17DE0045')
  await waitForMap(page)
  await expect(page.getByTestId('report-project')).toContainText('17DE0045')
  await expect(page.getByText(/^In Brgy\. San Roque\./)).toBeVisible()
})

test('photos are added as thumbnails and removed one by one', async ({ page }) => {
  await page.goto('/report')
  await page.getByLabel('Add photos').setInputFiles([PHOTO, PHOTO])
  await expect(page.getByRole('img', { name: /^Photo [12]:/ })).toHaveCount(2)
  await expect(page.getByText('Add more')).toBeVisible()
  await expect(page.getByText('Photos (optional · JPEG or PNG)')).toBeVisible()
  await page.getByRole('button', { name: 'Remove photo 1' }).click()
  await expect(page.getByRole('img', { name: /^Photo \d:/ })).toHaveCount(1)
  await expect(
    page.getByText(/a reviewer checks every report before it is published/),
  ).toBeVisible()
})
