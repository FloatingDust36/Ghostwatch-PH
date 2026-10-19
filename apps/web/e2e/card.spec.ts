import { expect, test, type Page } from '@playwright/test'

const MALOLOS = '/?lat=14.8433&lng=120.8114&zoom=9&pitch=55&bearing=-18'

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

/** A spot on screen with something deck.gl can pick under it (a column or a hex). */
async function somethingPickable(page: Page): Promise<{ x: number; y: number }> {
  const found = await page.evaluate(() => {
    const overlay = window.__ghostwatch!.overlay
    for (let y = 300; y < innerHeight - 150; y += 24) {
      for (let x = 450; x < innerWidth - 300; x += 24) {
        if (overlay.pickObject({ x, y, radius: 2 })) return { x, y }
      }
    }
    return null
  })
  if (!found) throw new Error('nothing pickable on screen')
  return found
}

const card = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })

test('clicking a column opens its card, and the link names it', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const spot = await somethingPickable(page)
  await page.mouse.click(spot.x, spot.y)

  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText(/MOCK-\d{6}/)
  await expect(page).toHaveURL(/project=MOCK-\d{6}/)

  await page.keyboard.press('Escape')
  await expect(card(page)).toBeHidden()
  await expect(page).not.toHaveURL(/project=/)
})

test('a clicked column moves to the center of the screen, close up', async ({ page }) => {
  await page.goto('/?lat=14.8433&lng=120.8114&zoom=8&pitch=55&bearing=-18')
  await waitForMap(page)
  const spot = await somethingPickable(page)
  await page.mouse.click(spot.x, spot.y)
  await expect(card(page)).toBeVisible()
  await expect(page).toHaveURL(/zoom=10&/, { timeout: 10_000 })
  // The highlighted column is now at the center: deck.gl finds it there.
  await page.waitForTimeout(500)
  const atCenter = await page.evaluate(() =>
    Boolean(
      window.__ghostwatch!.overlay.pickObject({
        x: innerWidth / 2,
        y: innerHeight / 2,
        radius: 12,
      }),
    ),
  )
  expect(atCenter).toBe(true)
})

test('a project picked from search flies there and lands centered', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  await page.getByRole('combobox', { name: /Search places/ }).fill('davao')
  await page.getByRole('group', { name: 'Projects' }).getByRole('option').first().click()
  await expect(page).toHaveURL(/lat=[67]\.\d+.*zoom=10&/, { timeout: 10_000 })
  await expect(card(page)).toBeVisible()
})

test('the card opens its full record a section at a time', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  // A project with signals, found in the data itself.
  const id = await page.evaluate(async () => {
    const records = await (await fetch('/data/mock/details/0000.json')).json()
    return records.find((r: { risk: { signals: unknown[] } | null }) => r.risk?.signals.length)
      .contract_id
  })
  await page.goto(`${MALOLOS}&project=${id}`)
  await waitForMap(page)
  await expect(card(page)).toContainText(id)

  await card(page)
    .getByRole('button', { name: /What we noticed/ })
    .click()
  await expect(card(page).getByRole('listitem').first()).toBeVisible()
  await card(page)
    .getByRole('button', { name: /Timeline/ })
    .click()
  await expect(card(page)).toContainText('Advertised')
  await card(page)
    .getByRole('button', { name: /Bidders/ })
    .click()
  await expect(card(page)).toContainText('Won')
})

test('a shared link reopens the same project', async ({ page }) => {
  await page.goto(`${MALOLOS}&project=MOCK-000123`)
  await waitForMap(page)
  await expect(card(page)).toContainText('MOCK-000123')
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(card(page)).toBeHidden()
})

test('a link to a project that is not in the data says so', async ({ page }) => {
  await page.goto(`${MALOLOS}&project=MOCK-999999`)
  // Looked for at once, not after the map loads: the notice hides itself after a few seconds.
  await expect(page.getByText('The project in this link isn’t in the current data.')).toBeVisible({
    timeout: 30_000,
  })
})

test('clicking a grouped area zooms into it', async ({ page }) => {
  await page.goto('/?lat=14.8&lng=120.9&zoom=2&pitch=40&bearing=0')
  await waitForMap(page)
  const spot = await somethingPickable(page)
  await page.mouse.click(spot.x, spot.y)
  await expect(page).toHaveURL(/zoom=10&/, { timeout: 10_000 })
})
