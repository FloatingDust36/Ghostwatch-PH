import { expect, test } from '@playwright/test'

test('the app loads and the theme toggle is remembered', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(page).toHaveTitle('GhostWatch PH')

  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible()
})

test('a bad shared link does not break the page', async ({ page }) => {
  await page.goto('/?zoom=banana&lat=999&project=%3Cscript%3E')
  await expect(page.getByRole('heading', { name: /GhostWatch/ })).toBeVisible()
})
