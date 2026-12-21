import { PlaywrightTestConfig } from "@playwright/test"
import path from "path"

// pedagog's checks: policy.json enforcement, the AI-features gate and the VS Code version. Run by
// .github/workflows/pedagog-checks.yaml against a built release (CODE_SERVER_TEST_ENTRY).
const config: PlaywrightTestConfig = {
  testDir: __dirname,
  timeout: 120000,
  retries: process.env.CI ? 1 : 0,
  // The tests share the machine's policy file, so they run one at a time.
  workers: 1,
  globalSetup: require.resolve("../utils/globalE2eSetup.ts"),
  reporter: "list",
  outputDir: path.join(__dirname, "../test-results/pedagog"),
  use: {
    browserName: "chromium",
    headless: true,
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
}

export default config
