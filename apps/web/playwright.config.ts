import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5173'

export default defineConfig({
  testDir: './e2e',
  use: { baseURL },
  // Uses the installed Microsoft Edge, so no separate browser download is needed.
  projects: [{ name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }],
  webServer: { command: 'pnpm dev', url: baseURL, reuseExistingServer: true },
})
