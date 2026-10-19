import { expect, test, type Page } from '@playwright/test'

// Where a project is built comes from its sites; the office that handles it is on the card
// (ADR 0015). Examples are from the generated mock data (fixed seed).
// City level (levels.ts): the summary and the badge are about Malolos City.
const MALOLOS = '/?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18'

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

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

interface Example {
  id: string
  sites: { latitude: number | null; longitude: number | null }[]
  labelled?: string
  found?: string
}

/** The first project in the mock data of a kind, so tests survive a regenerated dataset. */
function findExample(page: Page, kind: 'three sites' | 'mislabelled site'): Promise<Example> {
  return page.evaluate(async (kind) => {
    type Site = { latitude: number | null; longitude: number | null }
    type Signal = { code: string; sites?: number[]; labelled?: string; found?: string }
    type Record = { contract_id: string; sites: Site[]; risk: { signals: Signal[] } | null }
    for (const chunk of ['0000', '0001', '0002', '0003']) {
      const records: Record[] = await (await fetch(`/data/mock/details/${chunk}.json`)).json()
      for (const r of records) {
        if (kind === 'three sites' && r.sites.length === 3 && r.sites.every((s) => s.latitude)) {
          return { id: r.contract_id, sites: r.sites }
        }
        const flag = r.risk?.signals.find((s) => s.code === 'location_mismatch')
        if (kind === 'mislabelled site' && flag?.sites?.length === 1) {
          return { id: r.contract_id, sites: r.sites, labelled: flag.labelled, found: flag.found }
        }
      }
    }
    throw new Error(`no ${kind} example in the mock data`)
  }, kind)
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
  const example = await findExample(page, 'three sites')
  await openProject(page, example.id)
  await expect(card(page)).toContainText('one of 3 sites')
  const [first, second] = example.sites
  await expectViewNear(page, first.latitude!, first.longitude!, 10) // the first site, close up
  await card(page)
    .getByRole('button', { name: /^Sites/ })
    .click()
  const sites = card(page).getByRole('listitem')
  await expect(sites).toHaveCount(3)
  await sites.nth(1).getByRole('button').click()
  await expectViewNear(page, second.latitude!, second.longitude!)
})

test('the card says who handles a project, apart from where it is built', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  await openProject(page, 'MOCK-004129') // handled by the head office, built in Region III
  await card(page)
    .getByRole('button', { name: /^Full record/ })
    .click()
  await expect(card(page)).toContainText(
    'Roads Management Cluster II (Multilateral), DPWH Central Office',
  )
})

test('a site labelled with the wrong province is flagged', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const example = await findExample(page, 'mislabelled site')
  await openProject(page, example.id)
  await card(page)
    .getByRole('button', { name: /^What we noticed/ })
    .click()
  await expect(card(page)).toContainText(
    `1 site is labelled ${example.labelled}, but its map point is in ${example.found}`,
  )
})

test('a city shows how many projects are not pinned, and lists them', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const badge = page.getByRole('button', { name: /not pinned in Malolos City/ })
  await expect(badge).toBeVisible()
  await expect(page.getByTestId('unpinned-badge')).toHaveCount(1) // only the place the summary is about
  await badge.click()
  const list = page.getByRole('dialog', { name: /not pinned in Malolos City/ })
  await expect(list).toBeVisible()
  await list.getByRole('listitem').first().getByRole('button').click()
  await expect(list).toHaveCount(0)
  await expect(card(page)).toContainText('Not on the map.')
})

test('a region and a province show their not-pinned badge too', async ({ page }) => {
  for (const [zoom, place] of [
    [2, 'Central Luzon'],
    [4, 'Bulacan'],
  ] as const) {
    await page.goto(`/?lat=14.8433&lng=120.8114&zoom=${zoom}&pitch=55&bearing=-18`)
    await waitForMap(page)
    await expect(
      page.getByRole('button', { name: new RegExp(`not pinned in ${place}`) }),
    ).toBeVisible()
  }
})

test('the area summary counts what is not pinned and opens the same list', async ({ page }) => {
  await page.goto(MALOLOS)
  await waitForMap(page)
  const summary = page.getByTestId('area-summary')
  await summary.getByRole('button', { name: /not pinned/ }).click()
  await expect(page.getByRole('dialog', { name: /not pinned in Malolos City/ })).toBeVisible()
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
