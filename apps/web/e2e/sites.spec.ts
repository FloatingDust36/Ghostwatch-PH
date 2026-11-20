import { expect, test, type Page } from '@playwright/test'

// Where a project is built comes from its sites; the office that handles it is on the card
// (ADR 0015, 0020). Examples are real projects from the published snapshot.
// City level (levels.ts): the summary and the badge are about Malolos City.
const MALOLOS = '/map?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18'

test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search places, contract IDs, and projects' })
const card = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })

async function openProject(page: Page, id: string) {
  await searchBox(page).fill(id)
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText(id)
}

/** The map's center (from the link) ends up close to this spot. */
async function expectViewNear(page: Page, lat: number, lng: number, zoom?: number) {
  await expect
    .poll(
      () => {
        const url = new URL(page.url())
        const near =
          Math.abs(Number(url.searchParams.get('lat')) - lat) < 0.002 &&
          Math.abs(Number(url.searchParams.get('lng')) - lng) < 0.002
        return near && (zoom === undefined || Number(url.searchParams.get('zoom')) === zoom)
      },
      { timeout: 15_000 },
    )
    .toBe(true)
}

test('a contract with several sites lists them, and each one flies there', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  // 24I00011: three components, each pinned at its own coordinates.
  const [first, second] = [
    [10.3771629, 124.7404404],
    [10.3771334, 124.7404938],
  ]
  await openProject(page, '24I00011')
  await expect(card(page)).toContainText('one of 3 sites')
  await expectViewNear(page, first[0], first[1], 10) // the first site, close up
  await card(page)
    .getByRole('button', { name: /^Sites/ })
    .click()
  const sites = card(page).getByRole('listitem')
  await expect(sites).toHaveCount(3)
  await sites.nth(1).getByRole('button').click()
  await expectViewNear(page, second[0], second[1])
})

test('the card says who handles a project, apart from where it is built', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await openProject(page, '19C00039') // handled by the head office, built in Pampanga
  await card(page)
    .getByRole('button', { name: /^Full record/ })
    .click()
  await expect(card(page)).toContainText('Flood Control Management Cluster, DPWH Central Office')
  await expect(card(page)).toContainText('Pampanga')
})

test('components labelled with the wrong province are flagged', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await openProject(page, '24MC0100')
  await card(page)
    .getByRole('button', { name: /^Red flags/ })
    .click()
  await expect(card(page)).toContainText(
    '3 of 12 components are labelled CAPIZ, but their coordinates are in Cotabato',
  )
})

test('a city counts only pinned projects, so it has no not-pinned badge', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect(page.getByTestId('area-summary')).toContainText('Malolos City')
  await expect(page.getByTestId('unpinned-badge')).toHaveCount(0)
})

test('a province shows how many projects are not pinned, and lists them', async ({ page }) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=4&pitch=55&bearing=-18')
  await waitForMap(page)
  const badge = page.getByRole('button', { name: /567 not pinned in Bulacan/ })
  await expect(badge).toBeVisible()
  await expect(page.getByTestId('unpinned-badge')).toHaveCount(1) // only the place the summary is about
  await badge.click()
  const list = page.getByRole('dialog', { name: /not pinned in Bulacan/ })
  await expect(list).toBeVisible()
  await list.getByRole('listitem').first().getByRole('button').click()
  await expect(list).toHaveCount(0)
  await expect(card(page)).toContainText('Not on the map.')
})

test('a region shows its not-pinned badge too', async ({ page }) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=2&pitch=55&bearing=-18')
  await waitForMap(page)
  await expect(page.getByRole('button', { name: /not pinned in Central Luzon/ })).toBeVisible()
})

test('the area summary counts what is not pinned and opens the same list', async ({ page }) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=4&pitch=55&bearing=-18')
  await waitForMap(page)
  const summary = page.getByTestId('area-summary')
  await summary.getByRole('button', { name: /not pinned/ }).click()
  await expect(page.getByRole('dialog', { name: /not pinned in Bulacan/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: /not pinned/ })).toHaveCount(0)
})

test('regions read as names, north to south, BARMM included', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await page.getByRole('button', { name: /^Filters/ }).click()
  const region = page.getByRole('group', { name: 'Region' })
  const names = await region.getByRole('button').allTextContents()
  expect(names[0]).toBe('National Capital Region (NCR)')
  expect(names).toContain('Central Luzon (Region III)')
  expect(names).toContain('MIMAROPA Region')
  expect(names.at(-1)).toBe('Bangsamoro (BARMM)')
  expect(names).not.toContain('Central Office')
  await region.getByRole('button', { name: 'Central Luzon (Region III)' }).click()
  await expect(page).toHaveURL(/region=region-iii/)
})
