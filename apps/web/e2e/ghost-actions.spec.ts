import { expect, test, type Page } from '@playwright/test'

// Ghost's actions (A18) move the real map exactly as its controls do. Driven here through the
// dev build's hook, without the AI; the chat panel has its own tests.
test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

const CEBU = '0702200000' // the province (PSA)
const BULACAN = '0301400000'

async function waitForMap(page: Page) {
  await page.waitForFunction(
    () => window.__ghostwatch?.readyAt && window.__ghostwatch.ghost,
    null,
    {
      timeout: 60_000,
    },
  )
}

const act = (page: Page, name: string, args: Record<string, unknown> = {}) =>
  page.evaluate(([n, a]) => window.__ghostwatch!.ghost!(n, a), [name, args] as const)

const card = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })

test('Ghost focuses a place, filters, opens a card, and goes back to the country', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.goto('/map')
  await waitForMap(page)

  expect(await act(page, 'focus_place', { place: CEBU })).toEqual({
    done: 'Focused Cebu on the map',
  })
  await expect
    .poll(() => page.evaluate(() => window.__ghostwatch?.focused?.kind), { timeout: 15_000 })
    .toBe('province')
  await expect(page.getByTestId('area-summary')).toContainText('Cebu')

  const filtered = await act(page, 'set_filters', { filters: { bands: ['Worth a closer look'] } })
  expect(filtered).toMatchObject({ filters: { bands: ['Worth a closer look'] } })
  await expect(page).toHaveURL(/band=worth-a-closer-look/)
  await expect(
    page.getByRole('list', { name: 'Active filters' }).getByText('Worth a closer look'),
  ).toBeVisible()
  await act(page, 'clear_filters')
  await expect(page).not.toHaveURL(/band=/)

  expect(await act(page, 'open_project', { contract_id: '24mc0100' })).toEqual({
    done: "Opened 24MC0100's card",
    sites: 12,
  })
  await expect(card(page)).toContainText('24MC0100')

  await act(page, 'show_whole_country')
  await expect(card(page)).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => window.__ghostwatch?.focused ?? null), { timeout: 15_000 })
    .toBeNull()
})

test('Ghost switches views, lists what is not pinned, and opens the report form', async ({
  page,
}) => {
  await page.goto('/map')
  await waitForMap(page)

  await act(page, 'show_view', { view: 'table' })
  await expect(page).toHaveURL(/view=table/)
  await act(page, 'show_view', { view: 'map' })
  await expect(page).not.toHaveURL(/view=/)

  const listed = await act(page, 'show_not_pinned', { place: BULACAN })
  expect(listed).toMatchObject({ count: 567 })
  await expect(page.getByRole('dialog', { name: /not pinned in Bulacan/ })).toBeVisible()

  await act(page, 'open_report_form', { contract_id: '24MC0100' })
  await expect(page).toHaveURL(/\/report\?project=24MC0100/)
})

test('an action Ghost gets wrong says why, and the map stays as it was', async ({ page }) => {
  await page.goto('/map')
  await waitForMap(page)
  await expect(act(page, 'open_project', { contract_id: 'ZZ999999' })).rejects.toThrow(
    /No project has the contract ID ZZ999999/,
  )
  await expect(act(page, 'focus_place', { place: '9999999999' })).rejects.toThrow(/find_place/)
  await expect(card(page)).toHaveCount(0)
})
