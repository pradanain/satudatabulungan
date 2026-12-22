import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
const baseURL = `http://127.0.0.1:${port}`;
const defaultTestStoreDir = resolve(__dirname, "..", ".local", "playwright-test");

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    timeout: 120000,
    reuseExistingServer: !process.env.CI,
    env: {
      DATA_SOURCE_MODE: process.env.DATA_SOURCE_MODE ?? "mock",
      CKAN_BASE_URL: process.env.PLAYWRIGHT_CKAN_BASE_URL ?? "http://127.0.0.1:59999",
      NEXT_PUBLIC_CKAN_BASE_URL: process.env.PLAYWRIGHT_CKAN_BASE_URL ?? "http://127.0.0.1:59999",
      CKAN_API_KEY: process.env.PLAYWRIGHT_CKAN_API_KEY ?? "playwright-test-ckan-api-key",
      CKAN_DISABLE_AUTO_SYNC: process.env.CKAN_DISABLE_AUTO_SYNC ?? "true",
      INTERNAL_BOOTSTRAP_PASSWORD: process.env.INTERNAL_BOOTSTRAP_PASSWORD ?? "bulunganbisa",
      INTERNAL_SESSION_SECRET:
        process.env.INTERNAL_SESSION_SECRET ?? "playwright-test-session-secret-32chars",
      LOCAL_STORE_DIR: process.env.LOCAL_STORE_DIR ?? defaultTestStoreDir,
      LOCAL_UPLOADS_DIR:
        process.env.LOCAL_UPLOADS_DIR ?? resolve(defaultTestStoreDir, "uploads"),
    },
  },
});
