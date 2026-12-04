import { expect, test } from '@playwright/test'

// What processing found is in a project's Reports, apart from citizens' reports, and not on its
// card (ADR 0072). Both are read from Supabase (locally, the test schema, where publishing from the
// admin screen and the API's tests fill them).
test('processing findings are listed in Reports, marked apart from citizen reports', async ({
  page,
}) => {
  await page.goto('/map?view=reports')
  const reports = page.getByRole('region', { name: 'Reports', exact: true })
  const kinds = reports.getByRole('group', { name: 'Kind of report' })
  await expect(kinds.getByRole('button', { name: /Citizen Reports/ })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 30_000 },
  )
  await kinds.getByRole('button', { name: /Processing Findings/ }).click()
  const list = reports.getByRole('list', { name: 'Processing Findings' })
  const empty = reports.getByText('No processing findings published yet.')
  await expect(list.or(empty)).toBeVisible()
  test.skip(await empty.isVisible(), 'nothing found by processing is published in this schema yet')

  const first = list.locator(':scope > li').first()
  await expect(first).toContainText('GhostWatch Processing')

  // Its project opens on the map, and Back returns to the same kind of report.
  await first.locator('button', { hasText: '₱' }).click()
  await expect(page).toHaveURL(/project=/)
  await expect(page).not.toHaveURL(/view=reports/)
  await expect(reports).toBeHidden()
  await page.goBack()
  await expect(kinds.getByRole('button', { name: /Processing Findings/ })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 30_000 },
  )
})

test('the card has no processing findings, and offers the project’s reports', async ({ page }) => {
  await page.goto('/map?project=24MC0100')
  const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
  await expect(card).toContainText('24MC0100', { timeout: 30_000 })
  await expect(
    card.getByRole('button', { name: /Document Check|AI Review|Site Photos/ }),
  ).toHaveCount(0)
  const view = card.getByRole('button', { name: /View Reports|No Reports Yet/ })
  await expect(view).toBeVisible()
  await expect(
    card.getByRole('link', { name: 'Report what you see at this project' }),
  ).toBeVisible()
  test.skip((await view.textContent()) !== 'View Reports', '24MC0100 has no reports here yet')

  // The project's posts slide in beside the card; Back closes them, the card staying.
  await view.click()
  const drawer = page.getByRole('dialog', { name: 'Reports' })
  await expect(drawer).toContainText('24MC0100')
  await expect(drawer.getByRole('group', { name: 'Kind of report' })).toBeVisible()
  await expect(page).toHaveURL(/reports=true/)
  await page.goBack()
  await expect(drawer).toBeHidden()
  await expect(card).toBeVisible()
  // Esc closes the posts alone.
  await view.click()
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(card).toBeVisible()
})

test('the Reports tab shows the feed by itself, and Back brings the card back', async ({
  page,
}) => {
  await page.goto('/map?project=24MC0100')
  const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
  await expect(card).toContainText('24MC0100', { timeout: 30_000 })
  const tab = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Reports' })
  await tab.click()
  await expect(page.getByRole('region', { name: 'Reports', exact: true })).toBeVisible()
  await expect(card).toBeHidden()
  await expect(page).not.toHaveURL(/project=/)
  await page.goBack()
  await expect(card).toContainText('24MC0100')
})
