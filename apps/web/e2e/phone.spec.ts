import { expect, test } from '@playwright/test'

// Phones (design.md: ≤ 720 px): every screen fits the width, with no sideways scrolling.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

for (const path of ['/', '/map', '/map?view=table', '/map?view=reports', '/report', '/track']) {
  test(`${path} fits a phone's width`, async ({ page }) => {
    await page.goto(path)
    await page.locator('main, header').first().waitFor()
    await page.waitForTimeout(1000)
    const overflow = await page.evaluate(() => {
      const wide = [...document.querySelectorAll('body *')].filter((e) => {
        const box = e.getBoundingClientRect()
        // Contents of a box that scrolls on its own (the table) don't count, nor the backdrop's
        // beam and sun, which it clips.
        const scroller = e.parentElement?.closest('[class*="scroll"], [class*="table"]')
        const clipped = e.closest('[data-backdrop]')
        return box.width > 0 && box.right > innerWidth + 1 && !scroller && !clipped
      })
      return {
        page: document.documentElement.scrollWidth,
        wide: wide.slice(0, 3).map((e) => e.className.toString()),
      }
    })
    expect(overflow.page).toBe(390)
    expect(overflow.wide).toEqual([])
  })
}

test('on a phone the map’s top bar takes two rows, and panels open under it', async ({ page }) => {
  await page.goto('/map')
  const search = await page.getByLabel('Search places, contract IDs, and projects').boundingBox()
  const theme = await page.getByRole('button', { name: /^Switch to/ }).boundingBox()
  const about = await page.getByRole('button', { name: 'About this map' }).boundingBox()
  expect(Math.abs(theme!.y - search!.y)).toBeLessThan(8)
  expect(about!.y).toBeGreaterThan(search!.y + search!.height)
  await page.getByRole('button', { name: 'About this map' }).click()
  const panel = await page.getByRole('dialog', { name: 'About this map' }).boundingBox()
  expect(panel!.y).toBeGreaterThan(about!.y + about!.height)
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(390)
})

test('on a phone the card is a bottom sheet and the filter panel fits', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/map?lat=14.835&lng=120.815&zoom=8&project=22FC0015')
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 80_000 })
  const card = page.getByRole('dialog').filter({ hasText: '22FC0015' })
  await expect(card).toBeVisible()
  await page.waitForTimeout(800) // the card's spring settles
  const sheet = (await card.boundingBox())!
  expect(sheet.x).toBeGreaterThanOrEqual(0)
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(390)
  expect(Math.round(sheet.y + sheet.height)).toBeGreaterThan(844 - 24) // along the bottom edge
  expect(sheet.height).toBeLessThanOrEqual(844 * 0.7 + 1)
  await page.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Filters' }).click()
  const filters = (await page.getByRole('dialog', { name: 'Filter projects' }).boundingBox())!
  expect(filters.x).toBeGreaterThanOrEqual(0)
  expect(filters.x + filters.width).toBeLessThanOrEqual(390)
  expect(filters.y + filters.height).toBeLessThanOrEqual(844)
})
