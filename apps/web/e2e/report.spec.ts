import { expect, test } from '@playwright/test'

// Sends a real report through the page to the local API, which must run against the test schema:
//   $env:GHOSTWATCH_DB_SCHEMA='test'; uv run --package ghostwatch-api uvicorn ghostwatch_api.app:create_app --factory --host 127.0.0.1 --port 8000
// Skipped when that API isn't running.
const API = 'http://127.0.0.1:8000'

test.beforeEach(async ({ request }) => {
  const up = await request
    .get(`${API}/health`)
    .then((r) => r.ok())
    .catch(() => false)
  test.skip(!up, 'the local API (test schema) is not running')
})

test('a report about a project is sent from its card’s link, and tracked by its code', async ({
  page,
}) => {
  await page.goto('/report?project=24MC0100')
  await expect(page.getByTestId('report-project')).toContainText('24MC0100', { timeout: 20_000 })
  await page
    .getByLabel('Describe it in your own words')
    .fill('The rainwater collector listed for this project is not at the barangay hall.')
  await page.getByRole('button', { name: 'Send Report' }).click()

  const code = page.getByTestId('tracking-code')
  await expect(code).toHaveText(/^GW-[0-9A-Z]{5}-[0-9A-Z]{5}$/, { timeout: 20_000 })
  const sent = (await code.textContent())!
  // Named from its card, so the project is the match, told at once (ADR 0027).
  await expect(page.getByTestId('report-match')).toContainText('24MC0100')

  await page.getByRole('link', { name: 'Track It' }).click()
  await expect(page).toHaveURL(new RegExp(`/track\\?code=${sent}`))
  await expect(page.getByTestId('track-result')).toContainText('Received')
  await expect(page.getByTestId('track-match')).toContainText('24MC0100')
  // My reports: a row for the code with its status and project, the opened one marked.
  const mine = page.getByRole('region', { name: 'My Reports' })
  const row = mine.getByRole('row').filter({ hasText: sent })
  await expect(row).toContainText('Received')
  await expect(row).toContainText('24MC0100')
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(mine.getByRole('link', { name: 'Send Another Report' })).toHaveAttribute(
    'href',
    '/report',
  )
})

test('the form asks for a place and enough detail before sending', async ({ page }) => {
  await page.goto('/report')
  await page.getByLabel('Describe it in your own words').fill('Too short.')
  await page.getByRole('button', { name: 'Send Report' }).click()
  await expect(page.getByRole('alert')).toContainText('pin is on the spot')
})

test('an unknown code says so', async ({ page }) => {
  await page.goto('/track?code=GW-00000-00000')
  await expect(page.getByRole('alert')).toContainText('No report has the code GW-00000-00000')
})
