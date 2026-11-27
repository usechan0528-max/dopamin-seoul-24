import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT || 3119);
const workerPort = Number(process.env.PLAYWRIGHT_WORKER_PORT || 8791);
const dbDirectory = `.wrangler/e2e/${workerPort}`;
const baseURL = `http://127.0.0.1:${port}`;
const workerOrigin = `http://127.0.0.1:${workerPort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 2,
  use: {
    ...devices["Pixel 7"],
    defaultBrowserType: "chromium",
    baseURL,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: `npx --no-install wrangler d1 migrations apply DB --local --persist-to ${dbDirectory} && npx --no-install wrangler dev --persist-to ${dbDirectory} --port ${workerPort}`,
      url: workerOrigin + "/api/health",
      timeout: 120000,
      reuseExistingServer: !process.env.CI,
      env: {
        PUBLIC_REALTIME_ORIGIN: workerOrigin,
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
      },
    },
    {
      command: `npm run build && npm run start -- --hostname 127.0.0.1 --port ${port}`,
      url: baseURL,
      timeout: 120000,
      reuseExistingServer: !process.env.CI,
      env: {
        CLOUDFLARE_API_ORIGIN: workerOrigin,
        NIGHTMATE_NEXT_DIST: `.next-e2e/${port}`,
      },
    },
  ],
});
