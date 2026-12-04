import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// A reviewer at work (A12-B8 spec item 5): a report sent with no project named, the projects near
// its pin to choose from, not published with a reason of the reviewer's own, then found again
// among the decided reports. Needs the local API on the test schema; skipped without .env.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const env = Object.fromEntries(
  readFileSync(`${ROOT}.env`, 'utf8')
    .split('\n')
    .map((line) => line.trim().match(/^([A-Z_][A-Z0-9_]*)=(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => [m[1], m[2].trim()]),
)
const SUPABASE = env.SUPABASE_URL
const SECRET = env.SUPABASE_SECRET_KEY
const admin = {
  'Content-Type': 'application/json',
  apikey: SECRET,
  Authorization: `Bearer ${SECRET}`,
}
const API = 'http://127.0.0.1:8000'

test('a reviewer picks from the projects near the pin, and gives a reason of their own', async ({
  page,
}) => {
  test.skip(!SECRET, 'needs .env')
  test.setTimeout(120_000)
  // Matalam, Cotabato: near 24MC0100's sites; no project named.
  const words = `Walang ginawa dito sa barangay hall ${randomBytes(3).toString('hex')}, puro damo.`
  const form = new FormData()
  form.set('body', words)
  form.set('latitude', '7.2546')
  form.set('longitude', '124.99802')
  const sent = await fetch(`${API}/reports`, { method: 'POST', body: form })
  test.skip(sent.status !== 201, 'the local API is not running, or this network hit its limit')

  const email = `gw-e2e-reviewer-${randomBytes(4).toString('hex')}@example.com`
  const password = `Gw#${randomBytes(18).toString('base64url')}9a`
  const user = await fetch(`${SUPABASE}/auth/v1/admin/users`, {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ email, password, email_confirm: true }),
  })
  const { id } = (await user.json()) as { id: string }
  try {
    await fetch(`${SUPABASE}/rest/v1/rpc/set_staff`, {
      method: 'POST',
      headers: { ...admin, 'Content-Profile': 'test' },
      body: JSON.stringify({
        p_actor: id,
        p_user_id: id,
        p_email: email,
        p_role: 'reviewer',
        p_active: true,
      }),
    })
    await page.goto('/watchers')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    // A reviewer has the one tab.
    await expect(page.getByRole('tab')).toHaveText([/Review Reports/], { timeout: 20_000 })

    const list = page.getByRole('list', { name: 'Reports to review' })
    await list
      .getByRole('button')
      .filter({ hasText: words.slice(0, 42) })
      .click()

    // The projects near the pin, nearest first, with no ranking words.
    const which = page.getByRole('group', { name: 'Which project is it about?' })
    await expect(which).toContainText('Projects near the pin, nearest first')
    await expect(which).not.toContainText('clearly')
    const distances = await which
      .locator('label')
      .filter({ hasText: 'km away' })
      .evaluateAll((labels) =>
        labels.map((l) => Number(/([\d.]+) km away/.exec(l.textContent ?? '')?.[1])),
      )
    expect(distances.length).toBeGreaterThan(0)
    expect(distances).toEqual([...distances].sort((a, b) => a - b))

    // Not published, in the reviewer's own words.
    await page.getByLabel('Or don’t publish, because').selectOption('own')
    const own = page.getByLabel('The reason, in your words')
    await own.fill('Too short')
    await expect(page.getByRole('button', { name: 'Don’t Publish' })).toBeDisabled()
    await own.fill('The place in the photo is a private yard, not a public work.')
    await page.getByRole('button', { name: 'Don’t Publish' }).click()

    // Found again among the decided reports, read only.
    await page
      .getByRole('group', { name: 'Show' })
      .getByRole('button', { name: 'Not published' })
      .click()
    await page
      .getByRole('list', { name: 'Reports' })
      .getByRole('button')
      .filter({ hasText: words.slice(0, 42) })
      .click()
    await expect(page.getByText('The reporter was told:')).toBeVisible()
    await expect(page.getByText('The place in the photo is a private yard')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0)
    await page.getByRole('button', { name: 'All Reports' }).click()
    // The filter is kept on the way back.
    await expect(
      page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Not published' }),
    ).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin })
  }
})
