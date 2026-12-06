import { defineConfig, devices } from "@playwright/test";

process.env.DJANGO_SETTINGS_MODULE = "config.settings_e2e";
process.env.DJANGO_DEBUG = "true";
process.env.NEXAMIND_E2E_DB_NAME = "nexamind_e2e_db";
process.env.VITE_API_BASE_URL = "http://127.0.0.1:8000/api/v1";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  outputDir: "test-results",
  globalSetup: "./tests/e2e/global-setup.js",
  use: {
    ...devices["Desktop Chrome"],
    channel: "chromium",
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "python e2e_gemini_stub.py",
      cwd: "../backend",
      url: "http://127.0.0.1:8765/healthz",
      timeout: 30_000,
      reuseExistingServer: false,
      env: {
        ...process.env,
      },
    },
    {
      command:
        "python manage.py runserver 127.0.0.1:8000 --noreload",
      cwd: "../backend",
      url: "http://127.0.0.1:8000/api/v1/health/live/",
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        ...process.env,
        DJANGO_SETTINGS_MODULE: "config.settings_e2e",
        DJANGO_DEBUG: "true",
        NEXAMIND_E2E_DB_NAME: "nexamind_e2e_db",
      },
    },
    {
      command:
        "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort",
      url: "http://127.0.0.1:5173",
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        ...process.env,
        VITE_API_BASE_URL: "http://127.0.0.1:8000/api/v1",
      },
    },
  ],
});
