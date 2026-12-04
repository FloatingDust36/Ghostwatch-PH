import { expect, test, type Page } from '@playwright/test'

// Reports are the third view beside the map and the table: citizens' reports and, apart from them,
// what processing found. Both are read straight from Supabase (locally, the test schema: the API's
// tests publish a citizen report about 24MC0100 each run). Moderation itself is tested in apps/api.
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

/** Where on screen deck.gl draws the first report mark: found by halving the screen until the
 * part holding it is a few pixels across. */
async function reportMarkAt(page: Page) {
  return page.evaluate(() => {
    const overlay = window.__ghostwatch!.overlay
    const holds = (x: number, y: number, width: number, height: number) =>
      overlay.pickObjects({ x, y, width, height, layerIds: ['report-marks'] }).length > 0
    let box = { x: 0, y: 0, width: innerWidth, height: innerHeight }
    if (!holds(box.x, box.y, box.width, box.height)) return null
    while (box.width > 4 || box.height > 4) {
      const halves =
        box.width >= box.height
          ? [
              { ...box, width: Math.ceil(box.width / 2) },
              { ...box, x: box.x + Math.floor(box.width / 2), width: Math.ceil(box.width / 2) },
            ]
          : [
              { ...box, height: Math.ceil(box.height / 2) },
              { ...box, y: box.y + Math.floor(box.height / 2), height: Math.ceil(box.height / 2) },
            ]
      box = halves.find((h) => holds(h.x, h.y, h.width, h.height)) ?? halves[0]
    }
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
}

test('a project with published reports is marked on the map, and its mark opens them', async ({
  page,
}) => {
  await openReports(page) // skips when nothing is published
  await page.goto('/map?lat=7.2546&lng=124.998&zoom=10&pitch=0&bearing=0') // 24MC0100's site
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
  await expect.poll(() => reportMarkAt(page), { timeout: 15_000 }).not.toBeNull()
  const at = (await reportMarkAt(page))!
  await page.mouse.click(at.x, at.y)
  await expect(page).toHaveURL(/view=reports/)
  await expect(page.getByLabel('Search reports')).toHaveValue('24MC0100')
})

test('the home page shows the newest published reports', async ({ page }) => {
  await openReports(page) // skips when nothing is published
  await page.goto('/')
  const seen = page.getByRole('region', { name: 'The Newest Citizen Reports' })
  await expect(seen.getByRole('listitem').first()).toBeVisible({ timeout: 30_000 })
  await seen.getByRole('link', { name: 'All Citizen Reports' }).click()
  await expect(page).toHaveURL(/\/map\?view=reports/)
})
