import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Fetching from DPWH in an administrator's own browser (ADR 0050), end to end: the Import Project
// tab gives a fetch key; the real tool runs on DPWH's API page (played here: nothing is asked of
// DPWH), reads the list, fetches the new projects whole, and sends them in; they appear on the
// tab. Needs the local API on the test schema and the saved DPWH response; skipped without.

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
const RESPONSE = `${ROOT}data/raw/dpwh-api/2026-11-09/24MC0100.json`
const TOOL = `${ROOT}apps/web/public/tools/dpwh-fetch.js`
const DPWH = 'https://api.transparency.dpwh.gov.ph'

test('the fetch tool on DPWH’s page sends the new projects to the Import Project tab', async ({
  page,
  browser,
}) => {
  test.skip(!SECRET || !existsSync(RESPONSE), 'needs .env and the saved DPWH response')
  test.setTimeout(120_000)
  const email = `gw-e2e-fetch-${randomBytes(4).toString('hex')}@example.com`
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
        p_role: 'administrator',
        p_active: true,
      }),
    })
    await page.goto('/watchers')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('tab', { name: 'Import Project' }).click({ timeout: 20_000 })
    const card = page.getByRole('region', { name: 'Fetch from DPWH' })
    await expect(card.getByText('GhostWatch: fetch from DPWH')).toHaveAttribute(
      'href',
      /^javascript:/,
    )
    await card.getByRole('button', { name: 'Start a fetch' }).click()
    const key = (await card.locator('code').first().textContent())!.trim()
    expect(key.length).toBeGreaterThan(30)

    // DPWH's page, played: a list of two projects GhostWatch has never seen, and their records.
    const fresh = [1, 2].map(() => `TF${randomBytes(3).toString('hex').toUpperCase()}`)
    const saved = JSON.parse(readFileSync(RESPONSE, 'utf8'))
    const dpwh = await browser.newPage()
    let asked = 0
    await dpwh.route(`${DPWH}/**`, async (route) => {
      if (route.request().method() === 'GET') asked++
      const url = new URL(route.request().url())
      if (url.pathname === '/projects') {
        const data = fresh.map((contractId) => ({
          contractId,
          description: 'ROAD',
          status: 'Ongoing',
        }))
        return route.fulfill({
          json: {
            status: 200,
            code: 'SUCCESS',
            data: {
              data,
              pagination: { page: 1, limit: 100, totalCount: 2, totalPages: 1, hasNext: false },
            },
          },
        })
      }
      const contractId = url.pathname.split('/').pop()!
      return route.fulfill({ json: { ...saved, data: { ...saved.data, contractId } } })
    })
    // GhostWatch's API, reached from DPWH's https page through an https stand-in that forwards
    // to the local API (a public page may not call 127.0.0.1 directly; the live API is https).
    await dpwh.route('https://gw-api.test/**', async (route) => {
      const url = route.request().url().replace('https://gw-api.test', 'http://127.0.0.1:8000')
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': DPWH,
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Content-Type, X-GhostWatch-Fetch-Key',
          },
        })
      }
      const response = await route.fetch({ url })
      return route.fulfill({
        response,
        headers: { ...response.headers(), 'access-control-allow-origin': DPWH },
      })
    })
    await dpwh.goto(`${DPWH}/projects?page=1&limit=1`)
    dpwh.on('dialog', (dialog) => void dialog.accept(key))
    await dpwh.evaluate(() => {
      ;(window as unknown as { __gwFetch: object }).__gwFetch = { api: 'https://gw-api.test' }
    })
    await dpwh.addScriptTag({ path: TOOL })
    const panel = dpwh.getByRole('region', { name: 'GhostWatch fetch' })
    await expect(panel).toContainText('Done', { timeout: 60_000 })
    await expect(panel).toContainText('new 2')
    expect(asked).toBe(4) // the page opened, one list page, two records: nothing more

    // On the Import Project tab: the two new projects, and the fetch's progress.
    for (const contractId of fresh) {
      await expect(page.getByRole('button', { name: contractId })).toBeVisible({ timeout: 15_000 })
    }
    await expect(card.getByRole('status')).toContainText('added 2', { timeout: 10_000 })
    await dpwh.close()
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin })
  }
})
