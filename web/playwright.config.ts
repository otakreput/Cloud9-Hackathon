import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5173'
export default defineConfig({
  timeout: 60_000,
  testDir: './e2e',
  use: {
    baseURL,
    // Keep test startup deterministic even when Google Fonts is offline.
    launchOptions: {
      args: ['--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'],
    },
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
