import { expect, test, type Page } from '@playwright/test'

// The snapshot's 248,421 projects, plus any an administrator published from the admin screen
// (the local test schema has some, from the browser and API tests).
const ALL_PROJECTS = /24[89],\d{3}/

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

const card = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
const table = (page: Page) => page.getByRole('region', { name: 'Projects as a table' })

test('the table lists the same projects, most red flags first, and a row opens its card', async ({
  page,
}) => {
  await page.goto('/map?lat=14.8433&lng=120.8114&zoom=6&pitch=55&bearing=-18')
  await waitForMap(page)
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Table' }).click()
  await expect(page).toHaveURL(/view=table/)
  await expect(page.getByTestId('table-count')).toContainText(
    new RegExp(`${ALL_PROJECTS.source} projects`),
    {
      timeout: 20_000,
    },
  )
  const firstRow = table(page).getByRole('row').nth(1)
  await expect(firstRow).toContainText('3') // three kinds of red flag
  const id = (await firstRow.getByRole('button').textContent())!
  await firstRow.getByRole('button').click()
  await expect(card(page)).toContainText(id)

  // Back to the map, keeping the card.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Map' }).click()
  await expect(page).not.toHaveURL(/view=table/)
  await expect(table(page)).toHaveCount(0)
})

test('the table follows the filters and sorts by a column', async ({ page }) => {
  await page.goto('/map?region=region-iii&view=table')
  await waitForMap(page)
  await expect(page.getByTestId('table-count')).toContainText('24,927 projects match the filters', {
    timeout: 20_000,
  })
  await table(page)
    .getByRole('button', { name: /^Contract Amount/ })
    .click()
  await expect(table(page).getByRole('columnheader', { name: /Contract Amount/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  )
  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name: 'Next' })
    .click()
  await expect(table(page)).toContainText('Page 2 of 499')
})
