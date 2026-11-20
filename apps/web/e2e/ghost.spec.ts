import { expect, test, type Page } from '@playwright/test'

// Ghost's panel on the real map (A18). The gateway's answers are scripted here (no AI request);
// the tools and the map's actions are the real ones. The evaluation runs the real models.
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

const CEBU = '0702200000'

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 60_000 })
}

/** The gateway, scripted: each step answers with the next of `answers`, and records what came. */
async function scriptGateway(page: Page, answers: object[]) {
  const sent: { messages: { role: string; content?: string }[] }[] = []
  await page.route('**/ghost/step', async (route) => {
    sent.push(route.request().postDataJSON())
    const answer = answers.shift()
    await route.fulfill(
      answer
        ? { json: answer }
        : { status: 503, json: { detail: 'Ghost is busy right now. Please try again later.' } },
    )
  })
  return sent
}

const tools = (...calls: [string, Record<string, unknown>][]) => ({
  type: 'tools',
  calls: calls.map(([name, args], k) => ({ id: `c${k}`, name, arguments: args })),
  model: 'test',
})

test('Ghost looks Cebu up, focuses it on the map, and answers', async ({ page }) => {
  test.setTimeout(90_000)
  const sent = await scriptGateway(page, [
    tools(['find_place', { name: 'Cebu' }]),
    tools(['area_summary', { place: CEBU }], ['focus_place', { place: CEBU }]),
    { type: 'reply', text: 'Cebu has **many** projects. I focused it on the map.', model: 'test' },
  ])
  await page.goto('/map')
  await waitForMap(page)

  await page.getByRole('button', { name: /Ask Ghost/ }).click()
  const ghost = page.getByRole('dialog', { name: 'Ghost' })
  await ghost.getByLabel('Ask Ghost').fill('What are the projects in Cebu?')
  await ghost.getByRole('button', { name: 'Ask', exact: true }).click()

  await expect(ghost.getByText('I focused it on the map.')).toBeVisible({ timeout: 30_000 })
  const steps = ghost.getByRole('list', { name: 'What Ghost did' })
  await expect(steps).toContainText('Looked up “Cebu”')
  await expect(steps).toContainText('Counted the projects in Cebu')
  await expect(steps).toContainText('Focused Cebu on the map')
  await expect
    .poll(() => page.evaluate(() => window.__ghostwatch?.focused?.kind), { timeout: 15_000 })
    .toBe('province')

  // The gateway was sent the map's view and each tool's real result.
  expect(sent[0].messages[0]).toEqual({ role: 'user', content: 'What are the projects in Cebu?' })
  const summary = JSON.parse(sent[2].messages.at(-2)!.content!)
  expect(summary).toMatchObject({ place: 'Cebu', code: CEBU })
  expect(summary.projects).toBeGreaterThan(1000)

  // The conversation stays in the tab: closing and reopening shows it again.
  await page.keyboard.press('Escape')
  await expect(ghost).toHaveCount(0)
  await page.getByRole('button', { name: /Ask Ghost/ }).click()
  await expect(ghost.getByText('I focused it on the map.')).toBeVisible()
})

test('a busy Ghost says so, and the map keeps working', async ({ page }) => {
  await scriptGateway(page, [])
  await page.goto('/map')
  await waitForMap(page)
  await page.getByRole('button', { name: /Ask Ghost/ }).click()
  const ghost = page.getByRole('dialog', { name: 'Ghost' })
  await ghost.getByRole('button', { name: 'What are the projects in Cebu?' }).click()
  await expect(ghost.getByRole('alert')).toHaveText(
    'Ghost is busy right now. Please try again later.',
  )
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(ghost).toHaveCount(0) // one panel at a time
  await expect(page.getByRole('dialog', { name: 'Filter projects' })).toBeVisible()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('Ghost is a bottom sheet, with the map in view above it', async ({ page }) => {
    await page.goto('/map')
    await waitForMap(page)
    const button = page.getByRole('button', { name: /Ask Ghost/ })
    const summary = (await page.getByTestId('area-summary').boundingBox())!
    const at = (await button.boundingBox())!
    expect(at.y + at.height).toBeLessThanOrEqual(summary.y) // above the area summary
    await button.click()
    const sheet = (await page.getByRole('dialog', { name: 'Ghost' }).boundingBox())!
    expect(sheet.x).toBeGreaterThanOrEqual(0)
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(390)
    expect(sheet.y).toBeGreaterThan(844 * 0.3) // the top of the map stays in view
    expect(Math.round(sheet.y + sheet.height)).toBeGreaterThan(844 - 24)
  })
})
