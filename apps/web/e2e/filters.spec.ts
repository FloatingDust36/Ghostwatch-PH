import { expect, test, type Page } from '@playwright/test'

// City level (levels.ts): the summary is about Malolos City.
const MALOLOS = '/map?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18'

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

const filterButton = (page: Page) => page.getByRole('button', { name: /^Filters/ })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Filter projects' })
const chips = (page: Page) => page.getByRole('list', { name: 'Active filters' })
const summary = (page: Page) => page.getByTestId('area-summary')

test('a risk filter narrows the map and shows as a chip', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await expect(summary(page)).toContainText('Malolos City')
  await expect(page.getByTestId('legend-showing')).toHaveCount(0)

  await filterButton(page).click()
  const pill = panel(page).getByRole('button', { name: 'Worth a closer look' })
  await pill.click()
  await expect(pill).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page).getByRole('button', { name: /^Show [\d,]+ projects?$/ })).toBeVisible()
  await expect(page).toHaveURL(/band=worth-a-closer-look/)
  await expect(filterButton(page)).toHaveAccessibleName('Filters (1 on)')

  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(
    chips(page).getByRole('button', { name: 'Remove filter: Worth a closer look' }),
  ).toBeVisible()
  await expect(page.getByTestId('legend-showing')).toContainText(
    /Showing [\d,]+ of [\d,]+ projects/,
  )
  await expect(summary(page)).toContainText('matching')
})

test('filters in a link come back, and chips remove them one by one', async ({ page }) => {
  await page.goto(`${MALOLOS}&category=roads,bridges&band=worth-a-closer-look`)
  await waitForMap(page)
  await expect(filterButton(page)).toHaveAccessibleName('Filters (3 on)')
  await expect(chips(page).getByRole('button')).toHaveText([
    'Roads',
    'Bridges',
    'Worth a closer look',
    'Clear all',
  ])

  await chips(page).getByRole('button', { name: 'Remove filter: Bridges' }).click()
  await expect(page).toHaveURL(/category=roads&/)
  await expect(page).not.toHaveURL(/bridges/)

  await chips(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(chips(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/category=|band=/)
  await expect(filterButton(page)).toHaveAccessibleName('Filters')
})

test('nonsense filter words in a link are ignored', async ({ page }) => {
  await page.goto(`${MALOLOS}&band=not-a-band&region=nowhere`)
  await waitForMap(page)
  await expect(chips(page)).toHaveCount(0)
  await expect(filterButton(page)).toHaveAccessibleName('Filters')
})

test('the panel closes on a click outside and its toggles add up', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await filterButton(page).click()
  await panel(page).getByRole('button', { name: 'Roads' }).click()
  await panel(page).getByRole('button', { name: 'Bridges' }).click()
  await expect(page).toHaveURL(/category=roads,bridges/)
  await panel(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(page).not.toHaveURL(/category=/)
  await page.mouse.click(400, 500)
  await expect(panel(page)).toHaveCount(0)
})

test('the summary names the region when zoomed out, and the country further out', async ({
  page,
}) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=2&pitch=0&bearing=0')
  await waitForMap(page)
  await expect(summary(page)).toContainText('Region III')
  await page.goto('/map?lat=12&lng=122&zoom=0&pitch=0&bearing=0')
  await waitForMap(page)
  await expect(summary(page)).toContainText('Philippines')
})
