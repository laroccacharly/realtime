import { existsSync } from "node:fs"
import { defineConfig } from "@playwright/test"

const launchOptions = (): { readonly executablePath?: string; readonly args: Array<string> } => {
  const args = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]
  if (existsSync("/usr/bin/chromium")) {
    return { executablePath: "/usr/bin/chromium", args }
  }
  return { args }
}

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 20_000,
  fullyParallel: false,
  workers: 1,
  reporter: "failures",
  use: {
    browserName: "chromium",
    headless: true,
    launchOptions: launchOptions(),
  },
})
