import { expect, test } from '@playwright/test'

// The snapshot's 248,421 projects, plus any an administrator published from the admin screen
// (the local test schema has some, from the browser and API tests).
const ALL_PROJECTS = /24[89],\d{3}/
// The snapshot's 151,621 with at least one red flag, plus any of those published ones with one.
const FLAGGED = /151,6\d{2}/
// The snapshot's projects marked completed with no location in their record (25,5xx).
const COMPLETED_NO_LOCATION = /25,[56]\d{2}/

test('the home page asks where the projects are, with the records’ own numbers, and opens the map', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Nasaan ang proyekto?' })).toBeVisible()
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
  const footer = page.getByRole('contentinfo')
  await expect(footer.getByRole('navigation', { name: 'Explore' })).toBeVisible()
  await expect(footer.getByRole('link', { name: 'Track a Report' })).toHaveAttribute(
    'href',
    '/track',
  )
  await expect(footer).toContainText('not findings of wrongdoing')

  await page.getByRole('link', { name: 'Explore the Map' }).first().click()
  await expect(page).toHaveURL(/\/map/)
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
})

test('the mouse moves a magnifying glass over the home page’s background, and the words stay clickable', async ({
  page,
}) => {
  await page.goto('/')
  const background = page.getByTestId('hover-reveal')
  await expect(background).toHaveAttribute('aria-hidden', 'true')
  // The hollow building shows only inside a round lens that follows the mouse.
  const hollow = background.locator('> div').nth(1)
  await page.mouse.move(300, 300)
  await page.mouse.move(900, 500, { steps: 8 })
  await expect
    .poll(async () => (await hollow.evaluate((el) => (el as HTMLElement).style.clipPath)) ?? '')
    .toMatch(/^circle\(/)
  // The background never takes a click: the page's own button still does.
  await page.getByRole('link', { name: 'Explore the Map' }).first().click()
  await expect(page).toHaveURL(/\/map/)
})

test('the home page opens the table too', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Every Project, in a Table' }).first().click()
  await expect(page).toHaveURL(/\/map\?view=table/)
  await expect(page.getByTestId('table-count')).toContainText(
    new RegExp(`${ALL_PROJECTS.source} projects`),
    {
      timeout: 30_000,
    },
  )
})
