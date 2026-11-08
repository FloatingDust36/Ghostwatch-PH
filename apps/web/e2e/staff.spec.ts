import { expect, test } from '@playwright/test'

// The staff page signs in through Supabase Auth; the moderation itself is tested in apps/api with
// real accounts. Here: the page asks for an account, and says so when it doesn't match.
test('the staff page asks for a staff account', async ({ page }) => {
  await page.goto('/staff')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Email').fill('nobody@example.com')
  await page.getByLabel('Password').fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText('don’t match a staff account', {
    timeout: 20_000,
  })
  await expect(page.getByRole('tablist')).toHaveCount(0)
})
