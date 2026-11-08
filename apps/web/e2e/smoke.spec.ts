import { expect, test } from '@playwright/test'

// A returning visitor: the welcome has been answered (it has its own tests).
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

test('the app loads and the theme toggle is remembered', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/map')
  await expect(page).toHaveTitle('GhostWatch PH')

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible()
})

test('an unknown address shows a way back to the map', async ({ page }) => {
  await page.goto('/no-such-page')
  await expect(page.getByRole('alert')).toContainText('This page doesn’t exist')
  await page.getByRole('button', { name: 'Go to the map' }).click()
  await expect(page).toHaveURL(/\/map$/)
})
