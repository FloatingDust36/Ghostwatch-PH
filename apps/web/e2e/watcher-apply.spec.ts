import { expect, test, type Page } from '@playwright/test'

// Applying to be a watcher (A23), with the API stood in for (its own tests are in apps/api): no
// application is saved anywhere.
const CODE = 'GW-7KQ4M-2XP9D'

async function standIn(page: Page, status: { status: string; reason: string | null }) {
  const sent: unknown[] = []
  await page.route('**/watcher-applications', async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { code: CODE } })
  })
  await page.route('**/watcher-applications/*', (route) =>
    route.fulfill({
      json: { ...status, sent_at: '2026-12-11T02:00:00Z', decided_at: null },
    }),
  )
  return sent
}

test('someone applies, gets a code, and sees that it is waiting', async ({ page }) => {
  const sent = await standIn(page, { status: 'received', reason: null })
  await page.goto('/become-a-watcher')
  const send = page.getByRole('button', { name: 'Send Application' })
  await send.click()
  await expect(page.getByRole('alert')).toHaveText('Write your name.')
  await page.getByLabel('Name', { exact: true }).fill('Maria Santos')
  await page.getByLabel('Email').fill('maria@example.com')
  await page.getByLabel('City or municipality').fill('Malolos City, Bulacan')
  await page.getByLabel('Why do you want to help?').fill('I want to check the flood works near us.')
  await send.click()
  await expect(page.getByTestId('application-code')).toHaveText(CODE)
  await expect(page.getByRole('status')).toContainText('Waiting')
  expect(sent).toEqual([
    {
      name: 'Maria Santos',
      email: 'maria@example.com',
      place: 'Malolos City, Bulacan',
      reason: 'I want to check the flood works near us.',
    },
  ])
  // The browser keeps the code: coming back shows the status at once.
  await page.reload()
  await expect(page.getByRole('status')).toContainText('Waiting')
})

test('a code that was declined says why', async ({ page }) => {
  await standIn(page, { status: 'declined', reason: 'We aren’t adding more watchers right now.' })
  await page.goto('/become-a-watcher')
  await page.getByLabel('Your application code').fill(CODE.toLowerCase())
  await page.getByRole('button', { name: 'Check' }).click()
  await expect(page.getByRole('status')).toContainText('Not Approved')
  await expect(page.getByRole('status')).toContainText('We aren’t adding more watchers')
})
