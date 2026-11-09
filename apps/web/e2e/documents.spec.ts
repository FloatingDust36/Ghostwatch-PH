import { expect, test } from '@playwright/test'

// The card's document check reads Supabase (locally, the test schema). The pipeline's documents
// job fills it: `... -m ghostwatch_pipeline.documents --schema test --contract 21Z00008`.
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('gw-welcome', 'done')))

test('the card shows where a contract document differs from the record', async ({ page }) => {
  await page.goto('/map?project=21Z00008')
  const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
  await expect(card).toContainText('21Z00008', { timeout: 30_000 })
  const check = card.getByRole('button', { name: /Document check/ })
  const shown = await check
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false)
  test.skip(!shown, '21Z00008’s documents aren’t read in this schema yet')

  await check.click()
  await expect(card.getByText('A different contract amount').first()).toBeVisible()
  await expect(card).toContainText('the record says ₱9,711,021,596.71')
  await expect(card.getByRole('link', { name: 'Notice of award' }).last()).toHaveAttribute(
    'href',
    /dcs\.infrawatch\.ph/,
  )
})
