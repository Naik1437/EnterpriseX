import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e", testMatch: "**/*.pw.ts", retries: 0, workers: 1,
  use: { channel: process.env.PLAYWRIGHT_CHANNEL || undefined, screenshot: "only-on-failure" },
});
