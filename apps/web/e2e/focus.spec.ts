import { expect, test, type Page } from '@playwright/test'

// Picking a place (any level) fits it to the screen, draws its border, and fades the rest, until
// the map leaves it. With none picked, the place the pin lands on is focused the same way, on land
// and while no card is open. The map draws the borders of the level it is on.
const CEBU = '/map?lat=10.3&lng=123.9&zoom=4&pitch=55&bearing=-18'

test.beforeEach(({ page }) =>
  page.addInitScript(() => sessionStorage.setItem('gw-welcome', 'done')),
)

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search places, contract IDs, and projects' })
const focused = (page: Page) => page.evaluate(() => window.__ghostwatch?.focused ?? null)
const summary = (page: Page) => page.getByTestId('area-summary')
const pinLabel = (page: Page) =>
  page.getByRole('status', { name: 'Place at the center of the map' })

async function pick(page: Page, query: string, group: string, option: RegExp) {
  await searchBox(page).fill(query)
  await page
    .getByRole('group', { name: group })
    .getByRole('option', { name: option })
    .first()
    .click()
}

async function placeIndex(page: Page, list: string, name: string): Promise<number> {
  return page.evaluate(
    async ([list, name]) => {
      const places = await (await fetch('/data/latest/places.json')).json()
      return places[list].findIndex((p: { name: string }) => p.name === name)
    },
    [list, name],
  )
}

/** The border layers deck.gl draws now: which are shown, and how many lines each has. */
function borderLayers(page: Page) {
  return page.evaluate(() => {
    type Layer = { id: string; props: { visible: boolean; data: unknown[] } }
    const deck = (
      window.__ghostwatch!.overlay as unknown as { _deck: { props: { layers: Layer[] } } }
    )._deck
    return deck.props.layers
      .filter((layer) => layer.id.startsWith('borders-') && layer.props.visible !== false)
      .map((layer) => ({ level: layer.id.split('-')[1], lines: layer.props.data.length }))
  })
}

test('picking a city or municipality draws its border, and picking another moves it', async ({
  page,
}) => {
  test.slow() // two flights and a fresh page
  await page.goto(CEBU)
  await waitForMap(page)

  await pick(page, 'indang', 'Cities and municipalities', /Indang/)
  const indang = await placeIndex(page, 'municipalities', 'Indang')
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'municipality', index: indang })

  // Somewhere else entirely: the focus moves there.
  await pick(page, 'malolos', 'Cities and municipalities', /Malolos City/)
  const malolos = await placeIndex(page, 'municipalities', 'City of Malolos')
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'municipality', index: malolos })
})

test('with no place picked, the place the pin lands on is focused, on land only', async ({
  page,
}) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18') // Malolos City
  await waitForMap(page)
  const malolos = await placeIndex(page, 'municipalities', 'City of Malolos')
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'municipality', index: malolos })

  // The zoom bar's level changes the place: the province, Bulacan.
  await page.getByRole('slider', { name: 'Zoom' }).fill('4')
  const bulacan = await placeIndex(page, 'provinces', 'Bulacan')
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'province', index: bulacan })

  // Over the sea, off Mogpog, Marinduque: nothing is focused, though the pin names the coast.
  await page.goto('/map?lat=13.66147&lng=121.67628&zoom=5&pitch=0&bearing=0')
  await waitForMap(page)
  await expect(pinLabel(page)).toContainText('Off the coast')
  await page.waitForTimeout(1000)
  expect(await focused(page)).toBeNull()

  // The whole country: nothing is focused.
  await page.goto('/map')
  await waitForMap(page)
  await page.waitForTimeout(1000)
  expect(await focused(page)).toBeNull()
})

test('while a card is open, the project is what is in focus, not the place', async ({ page }) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=9&pitch=55&bearing=-18&project=24MC0100')
  await waitForMap(page)
  await expect(page.getByRole('dialog').filter({ hasText: '24MC0100' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await focused(page)).toBeNull()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect.poll(async () => (await focused(page))?.kind, { timeout: 20_000 }).toBe('barangay')
})

test('a province and a region can be picked and focused too', async ({ page }) => {
  await page.goto(CEBU)
  await waitForMap(page)
  await pick(page, 'bulacan', 'Provinces', /Bulacan/)
  const bulacan = await placeIndex(page, 'provinces', 'Bulacan')
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'province', index: bulacan })
  await expect(summary(page)).toContainText('Bulacan')

  await pick(page, 'central luzon', 'Regions', /Central Luzon/)
  await expect
    .poll(() => focused(page), { timeout: 20_000 })
    .toEqual({ kind: 'region', index: await placeIndex(page, 'regions', 'Region III') })
  await expect(summary(page)).toContainText('Central Luzon (Region III)')
})

test('while a barangay is in focus, the pin and summary name it, whatever the zoom', async ({
  page,
}) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18')
  await waitForMap(page)
  await searchBox(page).fill('santo nino')
  const option = page.getByRole('group', { name: 'Barangays' }).getByRole('option').first()
  const name = (await option.locator('strong').textContent())!
  await option.click()
  await expect.poll(async () => (await focused(page))?.kind, { timeout: 20_000 }).toBe('barangay')
  await expect(pinLabel(page)).toContainText(name)
  await expect(summary(page)).toContainText(name)

  // Zooming out past the city level lets it go: the pin follows the zoom again, and the
  // province it lands on is focused instead.
  const zoomOut = page.getByRole('slider', { name: 'Zoom' })
  await zoomOut.fill('4')
  await expect.poll(async () => (await focused(page))?.kind).toBe('province')
  await expect(pinLabel(page)).not.toContainText('Brgy.')
})

test('moving the center off the barangay’s border lets go, even within its box', async ({
  page,
}) => {
  test.slow() // a search, a flight, and a big full-detail border file
  await page.goto(CEBU)
  await waitForMap(page)
  await pick(page, 'lambusan', 'Barangays', /Lambusan/)
  await expect.poll(async () => (await focused(page))?.kind, { timeout: 20_000 }).toBe('barangay')
  const { index } = (await focused(page))!

  // A spot inside the barangay's box but outside its border (its full-detail one, as drawn).
  const spot = await page.evaluate(async (index) => {
    const barangays = await (await fetch('/data/latest/barangays.json')).json()
    const file = String(barangays[index].municipality).padStart(4, '0')
    const town = await (await fetch(`/data/latest/municipality-outlines/${file}.json`)).json()
    const entry = town.barangays.find((b: { barangay: number }) => b.barangay === index)
    const inside = (x: number, y: number) =>
      entry.polygons.some(([outer]: number[][][]) => {
        let odd = false
        for (let a = 0, b = outer.length - 1; a < outer.length; b = a++) {
          const [xa, ya] = outer[a]
          const [xb, yb] = outer[b]
          if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) odd = !odd
        }
        return odd
      })
    const [west, south, east, north] = entry.bbox
    for (let i = 1; i < 20; i++) {
      for (let j = 1; j < 20; j++) {
        const x = west + ((east - west) * i) / 20
        const y = south + ((north - south) * j) / 20
        if (!inside(x, y)) return [x, y]
      }
    }
    return null
  }, index)
  expect(spot).not.toBeNull()
  await page.evaluate((center) => {
    type Map = { jumpTo(options: { center: number[] }): void }
    ;(window.__ghostwatch!.overlay as unknown as { _map: Map })._map.jumpTo({ center: center! })
  }, spot)
  await expect.poll(async () => (await focused(page))?.index).not.toBe(index)
  // The columns no longer fade around the old place.
  const columnsFocus = await page.evaluate(() => {
    type Layer = { id: string; props: { updateTriggers: { getFillColor?: unknown[] } } }
    const deck = (
      window.__ghostwatch!.overlay as unknown as { _deck: { props: { layers: Layer[] } } }
    )._deck
    const columns = deck.props.layers.find((layer) => layer.id === 'project-columns')
    return columns?.props.updateTriggers.getFillColor?.[1] as { index: number } | null
  })
  expect(columnsFocus?.index).not.toBe(index)
})

for (const [zoom, level] of [
  [2, 'region'],
  [4, 'province'],
  [6.5, 'municipality'],
  [9, 'barangay'],
] as const) {
  test(`at zoom ${zoom} the map draws the borders between ${level} units only`, async ({
    page,
  }) => {
    await page.goto(`/map?lat=14.8433&lng=120.8114&zoom=${zoom}&pitch=55&bearing=-18`)
    await waitForMap(page)
    // Only the zoom's level is shown, with its lines (the barangay file is the biggest, 8.8 MB).
    await expect
      .poll(async () => [...new Set((await borderLayers(page)).map((layer) => layer.level))], {
        timeout: 25_000,
      })
      .toEqual([level])
    const lines = (await borderLayers(page)).reduce((sum, layer) => sum + layer.lines, 0)
    expect(lines).toBeGreaterThan(0)
  })
}
