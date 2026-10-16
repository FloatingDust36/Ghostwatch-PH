import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/?lat=14.8433&lng=120.8114&zoom=13&pitch=55&bearing=-18'

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search places, contract IDs, and projects' })
const card = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })

test('a town flies there', async ({ page }) => {
  await page.goto('/?lat=10.3&lng=123.9&zoom=9&pitch=55&bearing=-18') // Cebu
  await waitForMap(page)
  await searchBox(page).fill('malolos')
  await page
    .getByRole('group', { name: 'Places' })
    .getByRole('option', { name: /Malolos City/ })
    .click()
  await expect(page).toHaveURL(/lat=14\.8\d*&lng=120\.8\d*/, { timeout: 15_000 })
})

test('a barangay flies there, close up', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('santo nino')
  await page
    .getByRole('option', { name: /Brgy\. Santo Niño/ })
    .first()
    .click()
  await expect(page).toHaveURL(/zoom=15&/, { timeout: 15_000 })
})

test('a contract ID opens that project', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await searchBox(page).fill('mock-000123')
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText('MOCK-000123')
  await expect(page).toHaveURL(/project=MOCK-000123/)
})

test('a project with no coordinates flies to the barangay its record names', async ({ page }) => {
  await page.goto('/?lat=10.3&lng=123.9&zoom=12&pitch=55&bearing=-18') // Cebu
  await waitForMap(page)
  await searchBox(page).fill('MOCK-000068') // Sinawilan bridge, Digos City: no coordinates
  await expect(page.getByRole('option', { name: /Not on the map/ })).toBeVisible()
  await searchBox(page).press('Enter')
  await expect(card(page)).toContainText('The map shows Brgy. Sinawilan, the barangay its record')
  await expect(page).toHaveURL(/lat=6\.\d+&lng=125\.\d+&zoom=14\.5/, { timeout: 15_000 })
})

test('a project with no location opens too, and says so', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  // A project whose record has neither coordinates nor a town.
  const unmapped = await page.evaluate(async () => {
    const records = await (await fetch('/data/mock/details/0000.json')).json()
    return records.find((r: { location_method: string }) => r.location_method === 'none')
      .contract_id
  })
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
  await page.goto(`${MALOLOS}&project=MOCK-000123`)
  await waitForMap(page)
  await expect(card(page)).toBeVisible()
  await searchBox(page).fill('malolos')
  await searchBox(page).press('Escape')
  await expect(searchBox(page)).toHaveValue('')
  await expect(card(page)).toBeVisible()
})
