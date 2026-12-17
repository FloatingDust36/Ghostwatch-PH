import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

// Every screen a visitor can reach without signing in, plus the sign-in screen, scanned for what
// an automated checker can find (WCAG 2.1 A and AA: contrast, names, roles, labels, landmarks).
// It cannot judge everything (reading order, wording), so it supports a manual pass.
const SCREENS = [
  '/',
  '/map',
  '/report',
  '/track',
  '/reports',
  '/watchers',
  '/become-a-watcher',
  '/staff',
]

for (const theme of ['dark', 'light']) {
  for (const path of SCREENS) {
    test(`${path} has no detectable accessibility problems (${theme})`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('gw-theme', value), theme)
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      const summary = violations.map(
        (v) =>
          `${v.id} (${v.impact}): ${v.nodes.length} place(s), e.g. ${v.nodes[0]?.target.join(' ')}`,
      )
      expect(summary).toEqual([])
    })
  }
}

test('the scan does find a problem when there is one', async ({ page }) => {
  await page.setContent(
    '<html lang="en"><head><title>x</title></head><body><button></button></body></html>',
  )
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => v.id)).toContain('button-name')
})
