import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5173'

// Ask for the real GPU: without it the browser falls back to a slow software renderer, which
// makes map tests slow and performance numbers meaningless.
const gpu = ['--enable-gpu', '--ignore-gpu-blocklist']
if (process.platform === 'win32') gpu.push('--use-angle=d3d11')

export default defineConfig({
  testDir: './e2e',
  // Map data arrives in pieces (records, borders, descriptions); on a busy machine that can take
  // longer than the default 5 s, which made checks fail for reasons unrelated to the app.
  expect: { timeout: 10_000 },
  use: { baseURL, launchOptions: { args: gpu } },
  // Uses the installed Microsoft Edge, so no separate browser download is needed.
  projects: [{ name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }],
  webServer: { command: 'pnpm dev', url: baseURL, reuseExistingServer: true },
})
