import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      AUTH_SECRET: 'e2e-auth-secret-0123456789abcdef0123456789abcdef',
      AUTH_URL: `http://localhost:${PORT}`,
      AUTH_DEV_MAILBOX: '1',
      AUTH_GOOGLE_ID: 'e2e-google-client-id',
      AUTH_GOOGLE_SECRET: 'e2e-google-client-secret',
      AUTH_GITHUB_ID: 'e2e-github-client-id',
      AUTH_GITHUB_SECRET: 'e2e-github-client-secret',
      // Keep E2E hermetic: never talk to a real LiveKit server, even when the
      // developer's .env.local has real keys (Next.js does not override
      // variables that already exist in process.env).
      LIVEKIT_URL: '',
      LIVEKIT_API_KEY: '',
      LIVEKIT_API_SECRET: '',
      // Keep local E2E hermetic even when .env.local contains production-like
      // Postgres integration URLs. Tests intentionally exercise JSON stores.
      ENPASSANT_DATABASE_URL_POOLED: '',
      ENPASSANT_POSTGRES_URL: '',
      ENPASSANT_PRISMA_DATABASE_URL: '',
      DATABASE_URL: '',
      POSTGRES_URL: '',
    },
  },
});
