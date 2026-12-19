import { homedir } from "node:os"
import { Config, Context, Effect, Layer, Path } from "effect"

import { REALTIME_HOME_ENV } from "./constants.ts"

export interface PathsShape {
  readonly join: Path.Path["join"]
  readonly resolve: Path.Path["resolve"]
  readonly dirname: Path.Path["dirname"]
  readonly basename: Path.Path["basename"]
  readonly relative: Path.Path["relative"]
  readonly repositoryDir: string
  readonly migrationsDir: string
  readonly uiEntryPath: string
  readonly uiWorkletEntryPath: string
  readonly uiDistDir: string
  readonly uiIndexPath: string
  readonly homeDir: string
  readonly dataDir: string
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
      const repositoryDir = path.resolve(import.meta.dir, "..")
      const migrationsDir = path.resolve(import.meta.dir, "../migrations")
      const uiEntryPath = path.resolve(import.meta.dir, "../ui/index.html")
      const uiWorkletEntryPath = path.resolve(import.meta.dir, "../ui/src/audio/worklet.ts")
      const uiDistDir = path.resolve(import.meta.dir, "../ui/dist")
      const uiIndexPath = path.join(uiDistDir, "index.html")
      const homeDir = resolveHomeDir(override, path)
      const dataDir = path.join(homeDir, "data")
      const dbPath = path.join(dataDir, "realtime.db")

      return Paths.of({
        join: path.join,
        resolve: path.resolve,
        dirname: path.dirname,
        basename: path.basename,
        relative: path.relative,
        repositoryDir,
        migrationsDir,
        uiEntryPath,
        uiWorkletEntryPath,
        uiDistDir,
        uiIndexPath,
        homeDir,
        dataDir,
        dbPath,
      })
    }),
  )
}
