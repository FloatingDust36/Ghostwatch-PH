import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Needs the local API on the test schema for the watchers part (skipped without .env).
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

async function throwawayAdmin(): Promise<{ id: string; email: string; password: string }> {
  const email = `gw-e2e-admin-${randomBytes(4).toString('hex')}@example.com`
  // Random, and meeting the password rules (ADR 0036): a capital, a small letter, a number, a symbol.
  const password = `Gw#${randomBytes(18).toString('base64url')}9a`
  const user = await fetch(`${SUPABASE}/auth/v1/admin/users`, {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ email, password, email_confirm: true }),
  })
  const { id } = (await user.json()) as { id: string }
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
  return { id, email, password }
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/watchers')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByTestId('signed-in-as')).toHaveAttribute('aria-label', /Administrator/, {
    timeout: 20_000,
  })
}

// The browser's Back and Forward buttons move within a page instead of leaving it: between the
// watchers page's tabs, and out of an open project card on the map.
const MAP = '/map?lat=14.8433&lng=120.8114&zoom=9&pitch=55&bearing=-18'

async function waitForMap(page: Page) {
  await page.waitForFunction(() => window.__ghostwatch?.readyAt, null, { timeout: 30_000 })
}

async function somethingPickable(page: Page): Promise<{ x: number; y: number }> {
  const found = await page.evaluate(() => {
    const overlay = window.__ghostwatch!.overlay
    for (let y = 300; y < innerHeight - 150; y += 24) {
      for (let x = 450; x < innerWidth - 300; x += 24) {
        if (overlay.pickObject({ x, y, radius: 2 })) return { x, y }
      }
    }
    return null
  })
  if (!found) throw new Error('nothing pickable on screen')
  return found
}

test('Back closes a project card on the map instead of leaving it, and Forward opens it again', async ({
  page,
}) => {
  await page.goto('/')
  await page.goto(MAP)
  await waitForMap(page)
  const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
  const spot = await somethingPickable(page)
  await page.mouse.click(spot.x, spot.y)
  await expect(card).toBeVisible()
  await expect(page).toHaveURL(/project=/)

  await page.goBack()
  await expect(card).toBeHidden()
  await expect(page).toHaveURL(/\/map/)
  await expect(page).not.toHaveURL(/project=/)

  await page.goForward()
  await expect(card).toBeVisible()
  await expect(page).toHaveURL(/project=/)

  // Closing the card is a step too: Back brings it back, a second Back closes it again.
  await page.keyboard.press('Escape')
  await expect(card).toBeHidden()
  await page.goBack()
  await expect(card).toBeVisible()
})

test('Back moves between the watchers page’s tabs, and a tab survives a reload', async ({
  page,
}) => {
  test.skip(!SECRET, 'needs .env')
  test.setTimeout(120_000)
  const account = await throwawayAdmin()
  try {
    await signIn(page, account.email, account.password)
    // A tab's name may carry a count ("Review Reports 1 waiting").
    const tab = (name: string) =>
      page.getByRole('tab', { name: new RegExp(String.raw`^${name}( \d+ waiting)?$`) })
    await expect(tab('Review Reports')).toHaveAttribute('aria-selected', 'true')

    await tab('Team').click()
    await expect(page).toHaveURL(/tab=team/)
    await tab('Audit Log').click()
    await expect(page).toHaveURL(/tab=audit/)
    await expect(tab('Audit Log')).toHaveAttribute('aria-selected', 'true')

    await page.goBack()
    await expect(page).toHaveURL(/tab=team/)
    await expect(tab('Team')).toHaveAttribute('aria-selected', 'true')
    await page.goBack()
    await expect(page).not.toHaveURL(/tab=/)
    await expect(tab('Review Reports')).toHaveAttribute('aria-selected', 'true')
    await page.goForward()
    await expect(tab('Team')).toHaveAttribute('aria-selected', 'true')

    await page.reload()
    await expect(tab('Team')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${account.id}`, {
      method: 'DELETE',
      headers: admin,
    })
  }
})
