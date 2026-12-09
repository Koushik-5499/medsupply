import { defineConfig } from '@playwright/test';

const BACKEND_PORT = 18000;
const FRONTEND_PORT = 15173;
const E2E_API_KEY = 'e2e-demo-shared-key';
const usePreview = process.env.E2E_PREVIEW === 'true';
function stripTrailingSlashes(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return url.slice(0, end);
}

const externalTargetUrl = stripTrailingSlashes(process.env.E2E_TARGET_URL);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list']],
  use: {
    baseURL: externalTargetUrl ?? `http://127.0.0.1:${FRONTEND_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: externalTargetUrl
    ? undefined
    : [
        {
          command: `.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port ${BACKEND_PORT}`,
          cwd: '../backend',
          url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            ALLOWED_ORIGINS: `http://127.0.0.1:${FRONTEND_PORT},http://localhost:${FRONTEND_PORT}`,
            API_SHARED_SECRET: E2E_API_KEY,
            RATE_LIMIT: '600/minute',
            EXPLAIN_RATE_LIMIT: '120/minute',
            UPLOAD_RATE_LIMIT: '60/minute',
            GEMINI_API_KEY: '',
          },
        },
        {
          command: usePreview
            ? `npm run build && npm run preview -- --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`
            : `npm run dev -- --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`,
          cwd: '.',
          url: `http://127.0.0.1:${FRONTEND_PORT}`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            VITE_USE_MOCK: 'false',
            VITE_API_BASE_URL: `http://127.0.0.1:${BACKEND_PORT}`,
            VITE_API_KEY: E2E_API_KEY,
            VITE_USER_ROLE: 'pharmacist',
          },
        },
      ],
});
