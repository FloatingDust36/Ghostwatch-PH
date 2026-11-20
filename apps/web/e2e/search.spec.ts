import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/map?lat=14.8433&lng=120.8114&zoom=8&pitch=55&bearing=-18'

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

test('a city flies there', async ({ page }) => {
  await page.goto('/map?lat=10.3&lng=123.9&zoom=4&pitch=55&bearing=-18') // Cebu
  await waitForMap(page)
  await searchBox(page).fill('malolos')
  await page
    .getByRole('group', { name: 'Cities and municipalities' })
    .getByRole('option', { name: /Malolos City/ })
    .click()
  await expect(page).toHaveURL(/lat=14\.8\d*&lng=120\.8\d*/, { timeout: 15_000 })
})

test('a barangay is fitted to the screen and focused', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('santo nino')
  const option = page
    .getByRole('group', { name: 'Barangays' })
    .getByRole('option', { name: /Brgy\. Santo Niño/ })
    .first()
  const name = (await option.locator('strong').textContent())!
  await option.click()
  await expect
    .poll(() => page.evaluate(() => window.__ghostwatch?.focused?.kind), { timeout: 20_000 })
    .toBe('barangay')
  await expect(page.getByTestId('area-summary')).toContainText(name)
})

test('places are grouped by level, largest first', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('bulacan')
  const groups = page.getByRole('listbox', { name: 'Results' }).getByRole('group')
  await expect(groups.first()).toHaveAccessibleName('Provinces')
  await searchBox(page).fill('central luzon')
  await expect(page.getByRole('group', { name: 'Regions' })).toContainText('Region III')
  await searchBox(page).fill('metro manila')
  await expect(page.getByRole('group', { name: 'Regions' })).toContainText('NCR')
  await expect(page.getByRole('group', { name: 'Provinces' })).toHaveCount(0)
})

test('a contract ID opens that project', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('22fc0015')
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText('22FC0015')
  await expect(page).toHaveURL(/project=22FC0015/)
})

test('a project with no coordinates fits and focuses the province its record names', async ({
  page,
}) => {
  await page.goto('/map?lat=10.3&lng=123.9&zoom=7&pitch=55&bearing=-18') // Cebu
  await waitForMap(page)
  // 15AD0157: one component, no coordinates, components[].province ILOCOS SUR.
  const ilocosSur = await page.evaluate(async () => {
    const places = await (await fetch('/data/latest/places.json')).json()
    return places.provinces.findIndex((p: { name: string }) => p.name === 'Ilocos Sur')
  })
  await searchBox(page).fill('15AD0157')
  await expect(page.getByRole('option', { name: /Not on the map/ })).toBeVisible()
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText('The map shows Ilocos Sur, the province its record names')
  await expect
    .poll(() => page.evaluate(() => window.__ghostwatch?.focused), { timeout: 20_000 })
    .toEqual({ kind: 'province', index: ilocosSur })
})

test('a project with no location opens too, and says so', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  // 24A00297: its record lists no components, so no place at all.
  const unmapped = '24A00297'
  await searchBox(page).fill(unmapped)
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText(unmapped)
  await expect(card(page)).toContainText('no location on record')
  await expect(page).toHaveURL(/lat=14\.8433/) // nowhere to go: the map stays put
})

test('words from a description find projects', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('seawall hagonoy')
  const projects = page.getByRole('group', { name: 'Projects' }).getByRole('option')
  await expect(projects.first()).toContainText(/SEAWALL/, { timeout: 15_000 })
  await expect(projects.first()).toContainText(/HAGONOY/)
  await projects.first().click()
  await expect(card(page)).toContainText(/SEAWALL/)
})

test('nothing matching says so', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('zzqqxx')
  await expect(page.getByText('No places or projects match “zzqqxx”.')).toBeVisible({
    timeout: 15_000,
  })
})

test('Escape clears the search but leaves an open card open', async ({ page }) => {
  await page.goto(`${MALOLOS}&project=22FC0015`)
  await waitForMap(page)
  await expect(card(page)).toBeVisible()
  await searchBox(page).fill('malolos')
  await searchBox(page).press('Escape')
  await expect(searchBox(page)).toHaveValue('')
  await expect(card(page)).toBeVisible()
})
