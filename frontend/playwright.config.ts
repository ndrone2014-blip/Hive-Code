import { defineConfig } from "@playwright/test";

// End-to-end tests run against a running Hive Code (frontend + backend).
// Start both first (see docs/SETUP_GUIDE.md), with EMAIL_VERIFICATION_REQUIRED=false on the backend,
// then: npm run e2e   (set E2E_BASE_URL to test another address)
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  use: { baseURL: process.env.E2E_BASE_URL || "http://localhost:3000", viewport: { width: 1440, height: 900 }, trace: "off" },
});
