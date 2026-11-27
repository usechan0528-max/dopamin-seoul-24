import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT || 3119);
const workerPort = Number(process.env.PLAYWRIGHT_WORKER_PORT || 8791);
const baseURL = `http://127.0.0.1:${port}`;
const workerOrigin = `http://127.0.0.1:${workerPort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    ...devices["Pixel 7"],
    defaultBrowserType: "chromium",
    baseURL,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: `npm run api:test-server -- --port ${workerPort}`,
      url: workerOrigin + "/api/health",
      timeout: 120000,
      reuseExistingServer: !process.env.CI,
      env: { PUBLIC_REALTIME_ORIGIN: workerOrigin },
    },
    {
      command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
      url: baseURL,
      timeout: 120000,
      reuseExistingServer: !process.env.CI,
      env: {
        CLOUDFLARE_API_ORIGIN: workerOrigin,
        NIGHTMATE_NEXT_DIST: ".next-e2e",
      },
    },
  ],
});
