import { expect, test } from '@playwright/test'

test('"About this map" opens from the top bar and closes with Escape', async ({ page }) => {
  await page.goto('/map')
  const button = page.getByRole('button', { name: 'About This Map' })
  await button.click()
  const about = page.getByRole('dialog', { name: 'About This Map' })
  await expect(about).toContainText('Worth a closer look')
  await expect(about).toContainText('not findings of wrongdoing')
  await expect(about).toContainText('not legal boundaries')
  await expect(about.getByRole('link', { name: 'OpenStreetMap contributors' })).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'true')

  // Opening the filters closes it; the two panels never overlap.
  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(about).toHaveCount(0)
  await button.click()
  await expect(page.getByRole('dialog', { name: 'Filter Projects' })).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(about).toHaveCount(0)
})
