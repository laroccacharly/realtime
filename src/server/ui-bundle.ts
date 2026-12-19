import { Clock, Console, Effect, FileSystem } from "effect"

import { BunBuild } from "../adapters/bun-build.ts"
import { Paths } from "../paths.ts"

export const buildUi = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const bunBuild = yield* BunBuild
  const paths = yield* Paths
  const startedAt = yield* Clock.currentTimeMillis
  yield* fs.remove(paths.uiDistDir, { recursive: true, force: true })
  yield* bunBuild.build({
    entrypoints: [paths.uiEntryPath],
    outdir: paths.uiDistDir,
    conditions: ["production"],
    define: { "process.env.NODE_ENV": '"production"' },
    minify: true,
    publicPath: "/",
  })
  yield* bunBuild.build({
    entrypoints: [paths.uiWorkletEntryPath],
    outdir: paths.uiDistDir,
    naming: "audio-worklet.js",
    target: "browser",
    format: "esm",
    minify: true,
  })
  const elapsedMs = (yield* Clock.currentTimeMillis) - startedAt
  yield* Console.log(`Built the UI into ${paths.uiDistDir} in ${elapsedMs}ms`)
})
