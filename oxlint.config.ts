import tsLint, { defineConfig } from "ts-lint/config"

export default defineConfig({
  extends: [tsLint],
  overrides: [
    {
      // Effect UI is a public preview: every one of its APIs is marked experimental.
      files: ["ui/**/*.ts"],
      rules: { "effecttsgo/experimental-api-usage": "off" },
    },
    {
      // The test preload sets REALTIME_HOME synchronously before any module reads `src/paths.ts`.
      files: ["tests/preload.ts"],
      rules: {
        "effecttsgo/node-builtin-import": "off",
        "effecttsgo/process-env": "off",
      },
    },
    {
      // Playwright tests and config require native async/await and Node fs checks.
      files: ["playwright.config.ts", "tests/e2e/**/*.ts"],
      rules: {
        "effecttsgo/async-function": "off",
        "effecttsgo/node-builtin-import": "off",
        "ts-lint/no-run-promise": "off",
      },
    },
  ],
})
