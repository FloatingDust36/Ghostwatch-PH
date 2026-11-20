import { expect, test } from '@playwright/test'

// Every action works by keyboard, with focus visible (A13 acceptance 17).
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

/** Tab until the named control has focus (at most 150 presses: the table has 50 rows). */
async function tabTo(page: import('@playwright/test').Page, name: string | RegExp) {
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press('Tab')
    const label = await page.evaluate(
      () =>
        document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent,
    )
    if (label && (typeof name === 'string' ? label.trim() === name : name.test(label))) return
  }
  throw new Error(`Tab never reached ${name}`)
}

test('the map’s panels, view switch, and theme work from the keyboard, with focus shown', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.goto('/map')
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 80_000 })

  await tabTo(page, 'Filters')
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  expect(outline).toBe('solid')
  await page.keyboard.press('Enter')
  const filters = page.getByRole('dialog', { name: 'Filter projects' })
  await expect(filters).toBeVisible()
  await tabTo(page, 'Roads')
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/category=roads/)
  await page.keyboard.press('Escape')
  await expect(filters).toHaveCount(0)

  await tabTo(page, 'About this map')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'About this map' })).toBeVisible()
  await page.keyboard.press('Escape')

  await tabTo(page, 'Table')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/view=table/)
  await tabTo(page, /^\d{2}[A-Z0-9]{6}$/) // a row's contract ID opens its card
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Close' })).toBeVisible()
  await page.keyboard.press('Escape')

  await tabTo(page, /^Switch to (dark|light) mode$/)
  const before = await page.evaluate(() => document.documentElement.dataset.theme)
  await page.keyboard.press('Enter')
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .not.toBe(before)
})
