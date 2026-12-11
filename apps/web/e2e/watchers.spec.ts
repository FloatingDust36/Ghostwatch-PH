import { expect, test } from '@playwright/test'

// The watchers' area signs in through Supabase Auth; the moderation itself is tested in apps/api
// with real accounts. Here: the page asks for an account, and says so when it doesn't match.
test('the watchers page asks for a watcher account', async ({ page }) => {
  await page.goto('/watchers')
  await expect(page.getByRole('heading', { name: 'Watcher Sign-In' })).toBeVisible({
    timeout: 20_000,
  })
  await page.getByLabel('Email').fill('nobody@example.com')
  await page.getByLabel('Password', { exact: true }).fill('not-the-password')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page.getByRole('alert')).toContainText('don’t match a watcher account', {
    timeout: 20_000,
  })
  await expect(page.getByRole('tablist')).toHaveCount(0)
})

test('the old /staff address forwards to /watchers, keeping what follows (ADR 0036)', async ({
  page,
}) => {
  await page.goto('/staff?from=old#type=nothing')
  await expect(page).toHaveURL(/\/watchers\?from=old#type=nothing$/)
})

test('the home page leads to becoming a watcher, where watchers can sign in (ADR 0091)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('a[href="/watchers"]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Become a Watcher' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Become a Watcher' })).toBeVisible()
  await page.getByRole('link', { name: 'Watcher Sign In' }).click()
  await expect(page).toHaveURL(/\/watchers$/)
})
