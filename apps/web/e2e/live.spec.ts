import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Pages that update by themselves (ADR 0049): a watcher's list gains a report as it is sent, and
// the public Reports view gains it as it is published, neither page reloaded. Needs the local API
// on the test schema; skipped without .env.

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

test('a sent report reaches the watchers, and a published one the public, with no reload', async ({
  browser,
  page,
}) => {
  test.skip(!SECRET, 'needs .env')
  test.setTimeout(120_000)
  const email = `gw-e2e-live-${randomBytes(4).toString('hex')}@example.com`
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
    // The watcher, signed in, looking at the list.
    await page.goto('/watchers')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByRole('tab', { name: /Review Reports/ })).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(2000) // joined the topic

    // The public, looking at the Reports view.
    const publicPage = await browser.newPage()
    await publicPage.goto('/map?view=reports')
    await expect(publicPage.getByRole('region', { name: 'Reports', exact: true })).toBeVisible({
      timeout: 30_000,
    })
    await publicPage.waitForTimeout(2000)

    // A citizen sends a report.
    const words = `Sira na ang tulay ${randomBytes(3).toString('hex')} at may butas sa gitna ng daan.`
    const form = new FormData()
    form.set('body', words)
    form.set('latitude', '7.2546')
    form.set('longitude', '124.99802')
    form.set('contract_id', '24MC0100')
    const sent = await fetch('http://127.0.0.1:8000/reports', { method: 'POST', body: form })
    test.skip(sent.status !== 201, 'the local API is not running, or this network hit its limit')

    // It appears in the watcher's list by itself.
    const list = page.getByRole('list', { name: 'Reports to review' })
    const item = list.getByRole('button').filter({ hasText: words.slice(0, 30) })
    await expect(item).toBeVisible({ timeout: 15_000 })

    // Published: it appears in the public's Reports view by itself.
    await item.click()
    await page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(
      publicPage.getByRole('list', { name: 'Citizen Reports' }).getByText(words),
    ).toBeVisible({ timeout: 15_000 })

    // From the tracking page: the map at its project, its reports slid in, theirs first.
    const { code } = (await sent.json()) as { code: string }
    await publicPage.goto(`/track?code=${code}`)
    await publicPage.getByRole('link', { name: 'See It on the Map' }).click({ timeout: 30_000 })
    const first = publicPage
      .getByRole('dialog', { name: 'Reports' })
      .getByRole('list', { name: 'Citizen Reports' })
      .locator(':scope > li')
      .first()
    await expect(first).toContainText(words, { timeout: 30_000 })
    await expect(first).toContainText('Your report')
    await expect(publicPage).not.toHaveURL(/view=reports/)
    // An older link with a card on the Reports tab opens the map the same way.
    await publicPage.goto('/map?view=reports&project=24MC0100')
    await expect(publicPage.getByRole('dialog', { name: 'Reports' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(publicPage).not.toHaveURL(/view=reports/)
    await publicPage.close()
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin })
  }
})
