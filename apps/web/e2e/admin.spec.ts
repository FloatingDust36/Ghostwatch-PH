import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Import, run, review, and publish from the admin screen (A17, ADR 0031), end to end and for
// real: a throwaway administrator signs in, imports a record saved from DPWH's API, and runs a
// project on the map: the page drives the run, the API fetches its documents (politely, from
// dcs.infrawatch.ph), this browser reads the scanned pages with OCR, the free AI providers read
// the text. Then it is published and found on the public map. Reviews are tested in apps/api.
// Needs the local API on the test schema and the OCR models (pnpm ocr-models); skipped without.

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
// DPWH's real response for 24MC0100, saved from DPWH's site in a browser (not committed).
const RESPONSE = `${ROOT}data/raw/dpwh-api/2026-11-09/24MC0100.json`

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

/** Puts a project on the map into the list as a fetch would: its original record (from the map's
 *  own data), judged changed. The fetch itself is tested in fetch.spec.ts. */
async function asFetched(contractId: string, actor: string) {
  const script = [
    'import json, sys',
    'from ghostwatch_api.changes import source_record, what_changed',
    'record = source_record(sys.argv[1])',
    'print(json.dumps({"record": record, "changes": what_changed(record, "changed")}, default=str))',
  ].join('\n')
  const found = JSON.parse(
    execFileSync('uv', ['run', '--package', 'ghostwatch-api', 'python', '-c', script, contractId], {
      cwd: ROOT,
      encoding: 'utf8',
    }),
  ) as { record: Record<string, unknown>; changes: string[] }
  const call = async (path: string, init: RequestInit) => {
    const answer = await fetch(`${SUPABASE}/rest/v1/${path}`, {
      ...init,
      headers: { ...admin, 'Content-Profile': 'test', ...(init.headers as object) },
    })
    expect(answer.ok, `${path}: ${answer.status}`).toBe(true)
  }
  await call(`working_projects?contract_id=eq.${contractId}`, { method: 'DELETE' })
  // The map's data has the project: a published one, whose record was fingerprinted as 'x'.
  const now = new Date().toISOString()
  await call('projects', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      contract_id: contractId,
      status: 'published',
      source: 'huggingface',
      fingerprint: 'x',
      retrieved_at: now,
      published_at: now,
      published_fingerprint: 'x',
      published_retrieved_at: now,
    }),
  })
  // The fetched answer itself, kept in Storage as a fetch keeps it.
  const kept = await fetch(
    `${SUPABASE}/storage/v1/object/imports/test/${contractId}-as-fetched.json`,
    {
      method: 'POST',
      headers: { ...admin, 'x-upsert': 'true' },
      body: JSON.stringify(found.record),
    },
  )
  expect(kept.ok, `storage: ${kept.status}`).toBe(true)
  await call('rpc/import_project', {
    method: 'POST',
    body: JSON.stringify({
      p_actor: actor,
      p_contract_id: contractId,
      p_storage_path: `test/${contractId}-as-fetched.json`,
      p_sha256: '0'.repeat(64),
      p_record: found.record,
      p_fingerprint: 'as-fetched',
      p_changes: found.changes,
    }),
  })
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/watchers')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page.getByTestId('signed-in-as')).toHaveAttribute('aria-label', /Administrator/, {
    timeout: 20_000,
  })
}

const OCR_READY = existsSync(`${ROOT}apps/web/public/ocr/models/rec.onnx`)

test('an administrator imports a project, its page runs it with OCR, and it is published', async ({
  page,
}) => {
  test.skip(
    !SECRET || !OCR_READY || !existsSync(RESPONSE),
    'needs .env, the OCR models (pnpm ocr-models), and the saved DPWH response',
  )
  test.setTimeout(1_200_000)
  const account = await throwawayAdmin()
  try {
    await signIn(page, account.email, account.password)
    await page.getByRole('tab', { name: 'Import Project' }).click()
    await expect(page.getByRole('region', { name: 'Fetch from DPWH API' })).toBeVisible({
      timeout: 20_000,
    })

    // Running a real project already on the map: 21MD0026, whose documents are scans on
    // dcs.infrawatch.ph, put in the list as a fetch would; then the tab is reloaded to list it.
    await asFetched('21MD0026', account.id)
    await page.reload()
    await page.getByRole('tab', { name: 'Import Project' }).click()
    await page.getByRole('button', { name: 'Process 21MD0026' }).click()
    // The steps slide in from the right as the project is processed.
    const steps = page.getByRole('dialog', { name: 'Steps of 21MD0026' })
    await expect(steps).toContainText('Processing', { timeout: 60_000 })
    await expect(steps.getByRole('listitem').first()).toBeVisible({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(steps).toBeHidden()
    // The row says Processing meanwhile; when it is done the button says Review: it opens the
    // project's page.
    const review = page.getByRole('button', { name: 'Review 21MD0026' })
    await expect(review).toBeVisible({ timeout: 900_000 })
    await review.click()
    // It goes straight to the review page: the draft, with no steps drawer over it.
    await expect(page.getByRole('region', { name: 'Draft card' })).toContainText('LLABAN', {
      timeout: 60_000,
    })
    const trail = page.getByRole('dialog', { name: 'Steps of 21MD0026' })
    await expect(trail).toBeHidden()
    // The process is one press away: a scan, read in this browser.
    await page.getByRole('button', { name: 'View the Process' }).click()
    await expect(trail).toContainText('Compare with the Map')
    await expect(trail).toContainText('(OCR in the browser)')
    await expect(trail).toContainText('Prepare the Draft')
    await page.keyboard.press('Escape')
    await expect(trail).toBeHidden()

    // The project's page has its own tabs, where the watchers page's tabs sit. The card is not
    // one of them: it stays at the left, with the red flags beside it to begin with.
    await expect(page.getByRole('tab', { name: 'Review Reports' })).toHaveCount(0)
    const parts = page.getByRole('tablist', { name: 'The draft' })
    await expect(parts.getByRole('tab', { name: 'Project Card' })).toHaveCount(0)
    await expect(parts.getByRole('tab', { name: /^Red Flags/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // Its card offers the record exactly as DPWH answered it.
    const draftCard = page.getByRole('region', { name: 'Draft card' })
    await draftCard.getByRole('button', { name: 'Sources' }).click()
    await draftCard.getByRole('button', { name: 'See the Record as Received' }).click()
    await expect(draftCard.getByLabel('The record as received')).toContainText('21MD0026', {
      timeout: 30_000,
    })
    // The Documents tab: what the AI found in each reviewed document, with the documents open
    // beside it. Each tab is a step, so the browser's Back returns to the one before. The tab
    // says what it is, so its card has no heading repeating it.
    await parts.getByRole('tab', { name: /^Documents/ }).click()
    const documents = page.getByRole('region', { name: 'Documents', exact: true })
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toHaveCount(0)
    const viewer = page.getByRole('region', { name: 'Document viewer' })
    await expect(viewer.getByRole('img', { name: /^Page 1 of the/ }).first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(viewer.getByText(/^Page 1( of \d+)?$/).first()).toBeVisible()
    await expect(documents.getByRole('link', { name: 'Open the Document' })).toHaveCount(0)
    await expect(documents.getByRole('button', { name: /View Page|Add a Note/ })).toHaveCount(0)
    // A finding that quotes its document shows the passage highlighted on the page.
    const quoting = documents.getByRole('listitem').filter({ hasText: '“' }).first()
    if ((await quoting.count()) > 0) {
      await quoting.getByRole('button').first().click()
      await expect(viewer.getByTestId('passage').first()).toBeVisible({ timeout: 90_000 })
    }
    // Accept one finding, if the AI had any: only accepted findings reach the project's Reports.
    const accept = documents.getByRole('button', { name: 'Accepted' }).first()
    const accepted = (await accept.count()) > 0
    const meter = page.getByRole('button', { name: /\d+ of \d+ marked/ })
    if (accepted) {
      await accept.click()
      await expect(meter).toContainText(/1 of \d+ marked/)
    }
    // How much is marked opens into the list; a press on something unmarked goes to it.
    await meter.click()
    const list = page.getByRole('region', { name: 'What to mark' })
    const unmarked = list.getByRole('button', { name: /Not marked yet/ }).first()
    if ((await unmarked.count()) > 0) {
      const tab = await unmarked.evaluate(
        (el) => el.closest('section')!.querySelector('h4')!.innerText,
      )
      await unmarked.click()
      await expect(list).toBeHidden()
      await expect(parts.getByRole('tab', { name: new RegExp(`^${tab}`) })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expect(
        page.getByRole('tabpanel').getByRole('listitem').and(page.locator(':focus')),
      ).toHaveCount(1)
    } else await page.keyboard.press('Escape')
    await parts.getByRole('tab', { name: /^AI Review/ }).click()
    await expect(page.getByRole('region', { name: 'AI Review of the Record' })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('region', { name: 'Draft card' })).toBeVisible()
    // Running again is not offered here.
    await expect(page.getByRole('button', { name: /^Run( Again)?$/ })).toHaveCount(0)
    // The page's own Back goes to the list, past the tabs looked at, and the tabs there return.
    await page.getByRole('button', { name: '← Back' }).click()
    await expect(page.getByRole('tab', { name: 'Review Reports' })).toBeVisible()
    await page.getByRole('button', { name: 'Review 21MD0026' }).click()

    await page.getByRole('button', { name: 'Publish to Map' }).click()
    await expect(page.getByText('This draft is on the public map')).toBeVisible({ timeout: 30_000 })

    await page.goto('/map?project=21MD0026')
    const card = page.getByRole('dialog').filter({ hasText: 'not findings of wrongdoing' })
    await expect(card).toContainText('21MD0026', { timeout: 30_000 })
    // The card has no section of findings; they are in the project's Reports.
    await expect(card.getByRole('button', { name: /Document Check|AI Review/ })).toHaveCount(0)
    // DPWH's answer went public with the project.
    await card.getByRole('button', { name: /^Sources/ }).click()
    await card.getByRole('button', { name: 'See the Record as Received' }).click()
    await expect(card.getByLabel('The record as received')).toContainText('21MD0026', {
      timeout: 30_000,
    })
    if (accepted) {
      await card.getByRole('button', { name: 'View Reports' }).click()
      const drawer = page.getByRole('dialog', { name: 'Reports' })
      await expect(drawer).toContainText('21MD0026', { timeout: 30_000 })
      await expect(drawer.getByRole('list', { name: 'Processing Findings' })).toContainText(
        'GhostWatch Processing',
        { timeout: 30_000 },
      )
    }
  } finally {
    await fetch(`${SUPABASE}/auth/v1/admin/users/${account.id}`, {
      method: 'DELETE',
      headers: admin,
    })
  }
})
