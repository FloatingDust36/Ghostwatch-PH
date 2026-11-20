import { expect, test } from '@playwright/test'

// The snapshot's 248,421 projects, plus any an administrator published from the admin screen
// (the local test schema has some, from the browser and API tests).
const ALL_PROJECTS = /24[89],\d{3}/
// The snapshot's 38,892 with at least one red flag, plus any of those published ones with one.
const FLAGGED = /38,[89]\d{2}/
// The snapshot's projects marked completed with no location in their record (25,5xx).
const COMPLETED_NO_LOCATION = /25,[56]\d{2}/

test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

test('the home page asks where the projects are, with the records’ own numbers, and opens the map', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Nasaan ang proyekto?' })).toBeVisible()
  await expect(page.getByRole('img', { name: /drawn from DPWH's records/ })).toBeVisible({
    timeout: 20_000,
  })
  const records = page.getByRole('region', { name: 'What the records say' })
  await expect(records).toContainText(ALL_PROJECTS, { timeout: 20_000 })
  await expect(records).toContainText(COMPLETED_NO_LOCATION)
  await expect(records).toContainText('bilyon')
  await expect(records).toContainText(FLAGGED)
  // The real record, lit, with its fair caveat; and the cited context.
  const record = page.getByRole('article', { name: 'A real record' })
  await expect(record).toContainText('17O00008')
  await expect(record).toContainText('not a finding of wrongdoing')
  await expect(page.getByRole('link', { name: 'read the report', exact: true })).toHaveAttribute(
    'href',
    /gulfnews\.com/,
  )
  await expect(page.getByRole('heading', { name: /Bantayan natin/ })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toContainText('CC0-1.0')
  await expect(page.getByRole('contentinfo')).toContainText('not findings of wrongdoing')

  await page.getByRole('link', { name: 'Explore the map' }).click()
  await expect(page).toHaveURL(/\/map/)
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
})

test('the home page opens the table too', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Every project, in a table' }).click()
  await expect(page).toHaveURL(/\/map\?view=table/)
  await expect(page.getByTestId('table-count')).toContainText(
    new RegExp(`${ALL_PROJECTS.source} projects`),
    {
      timeout: 30_000,
    },
  )
})
