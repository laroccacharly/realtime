import { homedir } from "node:os"
import { Config, Context, Effect, Layer, Path } from "effect"

import { REALTIME_HOME_ENV } from "./constants.ts"

interface PathsShape {
  readonly join: Path.Path["join"]
  readonly dirname: Path.Path["dirname"]
  readonly migrationsDir: string
  readonly uiEntryPath: string
  readonly uiWorkletEntryPath: string
  readonly uiDistDir: string
  readonly dbPath: string
}

const resolveHomeDir = (override: string, path: Path.Path): string => {
  if (override !== "") {
    return override
  }
  return path.join(homedir(), ".realtime")
}

export class Paths extends Context.Service<Paths, PathsShape>()("realtime/paths") {
  static readonly layer: Layer.Layer<Paths, never, Path.Path> = Layer.effect(
    Paths,
    Effect.gen(function* () {
      const path = yield* Path.Path
      const override = yield* Config.String(REALTIME_HOME_ENV).pipe(
        Config.withDefault(""),
        Effect.orDie,
      )
      const migrationsDir = path.resolve(import.meta.dir, "../migrations")
      const uiEntryPath = path.resolve(import.meta.dir, "../ui/index.html")
      const uiWorkletEntryPath = path.resolve(import.meta.dir, "../ui/src/audio/worklet.ts")
      const uiDistDir = path.resolve(import.meta.dir, "../ui/dist")
      const homeDir = resolveHomeDir(override, path)
      const dataDir = path.join(homeDir, "data")
      const dbPath = path.join(dataDir, "realtime.db")

      return Paths.of({
        join: path.join,
        dirname: path.dirname,
        migrationsDir,
        uiEntryPath,
        uiWorkletEntryPath,
        uiDistDir,
        dbPath,
      })
    }),
  )
}
