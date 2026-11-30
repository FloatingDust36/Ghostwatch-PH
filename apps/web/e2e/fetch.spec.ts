import { expect, test, type Route } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Fetching from DPWH with one button (ADR 0054), end to end: on the Import Project tab the button
// reads the list through the site's Worker (played here: nothing is asked of DPWH), fetches the new
// projects' records, and sends them in; they appear on the tab, with what changed, one request
// every 2 seconds. Needs the local API on the test schema and the saved DPWH response; skipped
// without.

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

test('one button fetches new projects from DPWH into the Import Project tab', async ({ page }) => {
  test.skip(!SECRET || !existsSync(RESPONSE), 'needs .env and the saved DPWH response')
  test.setTimeout(120_000)
  // A fetch carries on from the last one: start from none.
  await fetch(`${SUPABASE}/rest/v1/fetches?id=gt.0`, {
    method: 'DELETE',
    headers: { ...admin, 'Content-Profile': 'test' },
  })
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

    // The Worker's answers, played: a list of two projects GhostWatch has never seen, and their records.
    const fresh = [1, 2].map(() => `TF${randomBytes(3).toString('hex').toUpperCase()}`)
    const saved = JSON.parse(readFileSync(RESPONSE, 'utf8'))
    const asked: { path: string; at: number; key: string | undefined }[] = []
    const note = (route: Route) => {
      const request = route.request()
      asked.push({
        path: new URL(request.url()).pathname,
        at: Date.now(),
        key: request.headers()['x-ghostwatch-fetch-key'],
      })
    }
    await page.route('**/dpwh/list*', async (route) => {
      note(route)
      const data = fresh.map((contractId) => ({
        contractId,
        description: 'ROAD',
        status: 'Ongoing',
      }))
      await route.fulfill({
        json: {
          status: 200,
          code: 'SUCCESS',
          data: {
            data,
            pagination: { page: 1, limit: 500, totalCount: 2, totalPages: 1, hasNext: false },
          },
        },
      })
    })
    await page.route('**/dpwh/record/*', async (route) => {
      note(route)
      const contractId = new URL(route.request().url()).pathname.split('/').pop()!
      await route.fulfill({ json: { ...saved, data: { ...saved.data, contractId } } })
    })

    await page.goto('/watchers')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('tab', { name: 'Import Project' }).click({ timeout: 20_000 })
    const card = page.getByRole('region', { name: 'Fetch from DPWH API' })
    await card.getByRole('button', { name: 'Fetch', exact: true }).click()

    // The two new projects appear in the list, with what changed, while the fetch goes on.
    for (const contractId of fresh) {
      await expect(page.getByRole('row').filter({ hasText: contractId })).toBeVisible({
        timeout: 30_000,
      })
    }
    await expect(page.getByRole('row').filter({ hasText: fresh[0] })).toContainText(
      'New to the map',
    )
    await expect(card.getByRole('group', { name: 'The latest fetch' })).toContainText('Done', {
      timeout: 30_000,
    })
    await expect(card.getByRole('group', { name: 'The latest fetch' })).toContainText(
      /Projects\s*2 of 2/,
    )
    await expect(card.getByRole('group', { name: 'The latest fetch' })).toContainText(/New\s*2/)
    // A finished fetch starts again from the button, it doesn't offer to carry on.
    await expect(card.getByRole('button', { name: 'Fetch', exact: true })).toBeVisible()

    // One list page, then the two records (in any order): nothing more, each with the key, no faster than one every 2 seconds.
    expect(asked[0].path).toBe('/dpwh/list')
    expect(
      asked
        .slice(1)
        .map((a) => a.path)
        .sort(),
    ).toEqual(fresh.map((id) => `/dpwh/record/${id}`).sort())
    expect(asked).toHaveLength(3)
    expect(asked.every((a) => a.key)).toBe(true)
    for (let i = 1; i < asked.length; i++) {
      expect(asked[i].at - asked[i - 1].at).toBeGreaterThanOrEqual(1900)
    }

    // The ID is only a label: Compare slides the changes in from the right, over the list.
    await page.getByRole('button', { name: `Changes in ${fresh[0]}: New to the map` }).click()
    const compare = page.getByRole('dialog', { name: `Changes in ${fresh[0]}` })
    await expect(compare).toContainText('isn’t in the map’s data', { timeout: 10_000 })
    await expect(compare).toContainText('contractId')
    await expect(card).toBeVisible() // the fetch panel stays where it is

    // View DPWH's JSON opens the fetched record in a new tab.
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      compare.getByRole('button', { name: /View DPWH’s JSON/ }).click(),
    ])
    await expect(tab.locator('body')).toContainText(`"contractId": "${fresh[0]}"`, {
      timeout: 20_000,
    })
    expect(tab.url()).toMatch(/^blob:/)
    await tab.close()
    await page.keyboard.press('Escape')
    await expect(compare).toBeHidden()

    // The stages (Fetch, Process, Review, Publish) count the list and filter it; pressed again,
    // they clear.
    const stages = page.getByRole('navigation', { name: 'The stages of a project' })
    await expect(stages.getByRole('button', { name: /^Fetch \d+$/ })).toBeVisible()
    const process = stages.getByRole('button', { name: /^Process \d+$/ })
    await process.click()
    await expect(page.getByRole('status').filter({ hasText: /^Showing \d+ of \d+$/ })).toBeVisible()
    await process.click()
    await expect(page.getByText(/^Showing \d+ of \d+$/)).toHaveCount(0)

    // Each project waiting has a Process button of its own (no ticking, no ID to click).
    await expect(page.getByRole('button', { name: `Process ${fresh[0]}` })).toBeEnabled()
    await expect(page.getByRole('checkbox')).toHaveCount(0)
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin })
  }
})
