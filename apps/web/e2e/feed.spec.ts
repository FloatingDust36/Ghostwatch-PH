import { expect, test } from '@playwright/test'

// The feed reads published reports straight from Supabase (locally, the test schema: the API's
// tests publish one about 24MC0100 each run). Moderation itself is tested in apps/api.
test('the feed lists published reports, and search narrows them', async ({ page }) => {
  await page.goto('/reports')
  await expect(page.getByRole('heading', { name: 'Citizen reports' })).toBeVisible()
  const feed = page.getByRole('list', { name: 'Published reports' })
  const empty = page.getByText('No reports published yet.')
  await expect(feed.or(empty)).toBeVisible({ timeout: 20_000 })
  test.skip(await empty.isVisible(), 'nothing published in this schema yet')

  await expect(feed.getByRole('listitem').first()).toContainText('not a finding')
  await page.getByLabel('Search reports').fill('zzqqxx no such words')
  await expect(feed.getByRole('listitem')).toHaveCount(0)
  await expect(page.getByText(/^0 of \d+ reports$/)).toBeVisible()
})

test('a project’s reports are one link away from its card', async ({ page }) => {
  await page.goto('/reports?project=24mc0100')
  await expect(page.getByText('Reports about project 24MC0100')).toBeVisible()
  await page.getByRole('button', { name: 'Show all reports' }).click()
  await expect(page).toHaveURL(/\/reports$/)
})
