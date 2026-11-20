import { expect, test } from '@playwright/test'

// A returning visitor: the welcome has been answered (it has its own tests).
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

test('"About this map" opens from the top bar and closes with Escape', async ({ page }) => {
  await page.goto('/map')
  const button = page.getByRole('button', { name: 'About this map' })
  await button.click()
  const about = page.getByRole('dialog', { name: 'About this map' })
  await expect(about).toContainText('Worth a closer look')
  await expect(about).toContainText('Location labels disagree')
  await expect(about).toContainText('not legal boundaries')
  await expect(about.getByRole('link', { name: 'OpenStreetMap contributors' })).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'true')

  // Opening the filters closes it; the two panels never overlap.
  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(about).toHaveCount(0)
  await button.click()
  await expect(page.getByRole('dialog', { name: 'Filter projects' })).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(about).toHaveCount(0)
})
