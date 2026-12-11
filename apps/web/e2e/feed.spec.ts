import { expect, test, type Page } from '@playwright/test'

// Reports are the third view beside the map and the table: citizens' reports, read straight from
// Supabase (locally, the test schema: the API's tests publish a report about 24MC0100 each run).
// Moderation itself is tested in apps/api.
const reports = (page: Page) => page.getByRole('region', { name: 'Reports', exact: true })

async function openReports(page: Page, url = '/map?view=reports') {
  await page.goto(url)
  const list = reports(page).getByRole('list', { name: 'Citizen Reports' })
  const empty = reports(page).getByText('No reports published yet.')
  await expect(list.or(empty)).toBeVisible({ timeout: 30_000 })
  test.skip(await empty.isVisible(), 'nothing published in this schema yet')
  return list
}

test('the Reports view lists published reports, and search narrows them', async ({ page }) => {
  const list = await openReports(page)
  await expect(
    page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Reports' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(list.getByRole('listitem').first()).toContainText('Anonymous')
  await page.getByLabel('Search reports').fill('zzqqxx no such words')
  await expect(list.getByRole('listitem')).toHaveCount(0)
  await expect(page.getByText(/^0 of \d+ reports$/)).toBeVisible()
})

test('a report opens its project on the map, and filters narrow the reports', async ({ page }) => {
  const list = await openReports(page)
  await list
    .getByRole('button', { name: /24MC0100/ })
    .first()
    .click()
  await expect(
    page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' }),
  ).toContainText('24MC0100')
  await expect(page).not.toHaveURL(/view=reports/)
  await expect(page).toHaveURL(/project=24MC0100/)
  await expect(reports(page)).toBeHidden()
  // One step back is the feed again, without the card.
  await page.goBack()
  await expect(list).toBeVisible()
  await expect(page).not.toHaveURL(/project=/)

  // Region III's filter: 24MC0100 is in Cotabato, so its reports drop out.
  await page.goto('/map?view=reports&region=region-iii')
  await expect(page.getByTestId('reports-filtered')).toContainText(/^0 of \d+ reports/, {
    timeout: 30_000,
  })
})

test('the old /reports address lands on the Reports view', async ({ page }) => {
  await page.goto('/reports')
  await expect(page).toHaveURL(/\/map\?view=reports/)
})

test('the home page shows the newest published reports', async ({ page }) => {
  await openReports(page) // skips when nothing is published
  await page.goto('/')
  const seen = page.getByRole('region', { name: 'The Newest Citizen Reports' })
  await expect(seen.getByRole('listitem').first()).toBeVisible({ timeout: 30_000 })
  await seen.getByRole('link', { name: 'All Citizen Reports' }).click()
  await expect(page).toHaveURL(/\/map\?view=reports/)
})
