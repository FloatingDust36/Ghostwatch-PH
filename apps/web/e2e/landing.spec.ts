import { expect, test } from '@playwright/test'

// The snapshot's 248,421 projects, plus any an administrator published from the admin screen
// (the local test schema has some, from the browser and API tests).
const ALL_PROJECTS = /24[89],\d{3}/
// The snapshot's 38,892 with at least one red flag, plus any of those published ones with one.
const FLAGGED = /38,8\d{2}/

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

test('the home page explains the project with the real numbers, and opens the map', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: /warrant a closer look/ })).toBeVisible()
  const numbers = page.getByRole('region', { name: 'The data in numbers' })
  await expect(numbers).toContainText(ALL_PROJECTS, { timeout: 20_000 })
  await expect(numbers).toContainText('₱6.4T') // in contracts
  await expect(numbers).toContainText(FLAGGED) // with at least one red flag
  await expect(numbers).toContainText('33,674') // with no map point
  await expect(page.getByRole('contentinfo')).toContainText('CC0-1.0')
  await expect(page.getByRole('contentinfo')).toContainText('not findings of wrongdoing')

  await page.getByRole('link', { name: 'Explore the map' }).click()
  await expect(page).toHaveURL(/\/map/)
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
})

test('the home page opens the table too', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Browse as a table' }).click()
  await expect(page).toHaveURL(/\/map\?view=table/)
  await expect(page.getByTestId('table-count')).toContainText(
    new RegExp(`${ALL_PROJECTS.source} projects`),
    {
      timeout: 30_000,
    },
  )
})
