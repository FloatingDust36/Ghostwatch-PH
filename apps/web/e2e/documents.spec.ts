import { expect, test } from '@playwright/test'

// What the AI found is on a project's card, under AI Findings, and not among the Reports, which are
// citizens' only (ADR 0096).
test('the Reports view lists citizen reports only', async ({ page }) => {
  await page.goto('/map?view=reports')
  const reports = page.getByRole('region', { name: 'Reports', exact: true })
  await expect(reports.getByRole('searchbox')).toBeVisible({ timeout: 30_000 })
  await expect(reports.getByRole('group', { name: 'Kind of report' })).toHaveCount(0)
  await expect(reports.getByText('Processing Findings')).toHaveCount(0)
})

test('the card offers the project’s reports beside it', async ({ page }) => {
  await page.goto('/map?project=24MC0100')
  const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' }).first()
  await expect(card).toContainText('24MC0100', { timeout: 30_000 })
  const view = card.getByRole('button', { name: /View Reports|No Reports Yet/ })
  await expect(view).toBeVisible()
  await expect(
    card.getByRole('link', { name: 'Report what you see at this project' }),
  ).toBeVisible()
  test.skip(
    !(await view.textContent())?.startsWith('View Reports'),
    '24MC0100 has no reports here yet',
  )

  // The project's posts slide in beside the card; Back closes them, the card staying.
  await view.click()
  const drawer = page.getByRole('dialog', { name: 'Reports' })
  await expect(drawer).toContainText('24MC0100')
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
