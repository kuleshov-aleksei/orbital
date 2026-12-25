import { defineConfig, devices } from "@playwright/test"
import type { ReporterDescription } from "@playwright/test"
import { E2E_SUPERADMIN_KEY } from "./tests/e2e/_superadmin"

const FRONTEND_URL = "http://127.0.0.1:3000"
const BACKEND_URL = "http://127.0.0.1:8080"
const summaryMode = process.env.PLAYWRIGHT_SUMMARY_ONLY === "1"
const serverOutput = summaryMode ? "ignore" : "pipe"

const reporters: ReporterDescription[] = summaryMode
  ? [["./tests/reporters/summary-reporter.ts"], ["html", { open: "never" }]]
  : process.env.CI
    ? [["github"], ["html"]]
    : [["list"], ["html"]]

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  // Backend is a fresh single-tenant server on :8080 (dedicated e2e DB, wiped
  // each run). Run serially to avoid cross-test interference.
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: reporters,
  use: {
    baseURL: FRONTEND_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        permissions: ["microphone"],
        launchOptions: {
          args: [
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--no-sandbox",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      // E2E uses a dedicated SQLite DB that is wiped before each run so runs
      // don't affect each other and real dev data stays untouched. The admin
      // user is appointed with SUPERADMIN_KEY (ensureAdmin in _helpers.ts).
      // Text channels and attachments: only the Meilisearch and Garage keys
      // come from ../.env (when present), and messages go to their own index,
      // never the dev one. Without them those specs skip.
      command:
        "sh -c 'rm -f data/orbital-e2e.db data/orbital-e2e.db-* && " +
        'KEYS=$(grep -E "^(MEILI_MASTER_KEY|MEILI_API_KEY|GARAGE_DEFAULT_ACCESS_KEY|GARAGE_DEFAULT_SECRET_KEY|GARAGE_DEFAULT_BUCKET)=" ../.env 2>/dev/null | tr -d "\\"" | xargs); ' +
        'if [ -n "$KEYS" ]; then export $KEYS; fi; ' +
        // Seasonal events off: in season the advent calendar and Wrapped pop up
        // over the app and block every click.
        "NY2026_ENABLED=false WRAPPED_ENABLED=false " +
        `SUPERADMIN_KEY=${E2E_SUPERADMIN_KEY} ` +
        "MEILI_INDEX=text_messages_playwright DATABASE_PATH=data/orbital-e2e.db DATA_DIR=data " +
        "RATE_LIMIT_AUTH_PER_MINUTE=1000 RATE_LIMIT_GUEST_PER_HOUR=1000 " +
        "RATE_LIMIT_OAUTH_PER_MINUTE=1000 RATE_LIMIT_GUEST_UPLOAD_PER_HOUR=1000 " +
        "RATE_LIMIT_USER_UPLOAD_PER_HOUR=1000 RATE_LIMIT_DEBUG_LOG_PER_MINUTE=1000 " +
        "go run ./cmd/server'",
      cwd: "../backend",
      url: `${BACKEND_URL}/api/health`,
      reuseExistingServer: false,
      stdout: serverOutput,
      stderr: serverOutput,
    },
    {
      command: "pnpm run dev -- --host 127.0.0.1 --port 3000",
      cwd: ".",
      url: FRONTEND_URL,
      reuseExistingServer: !process.env.CI,
      stdout: serverOutput,
      stderr: serverOutput,
    },
  ],
})
