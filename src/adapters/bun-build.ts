import { Array, Context, Effect, Layer, pipe } from "effect"

import { UiBuildError } from "../errors.ts"

const formatLogs = (logs: ReadonlyArray<BuildMessage | ResolveMessage>): string =>
  pipe(
    logs,
    Array.map((log) => log.message),
    Array.join("\n"),
  )

const runBuild = (config: Bun.BuildConfig): Effect.Effect<void, UiBuildError> =>
  Effect.tryPromise({
    try: () => Bun.build({ ...config, throw: false }),
    catch: (cause) =>
      new UiBuildError({
        entry: Array.join(config.entrypoints, ", "),
        logs: globalThis.String(cause),
      }),
  }).pipe(
    Effect.flatMap((output) => {
      if (output.success) {
        return Effect.void
      }
      return Effect.fail(
        new UiBuildError({
          entry: Array.join(config.entrypoints, ", "),
          logs: formatLogs(output.logs),
        }),
      )
    }),
  )

export class BunBuild extends Context.Service<
  BunBuild,
  { readonly build: (config: Bun.BuildConfig) => Effect.Effect<void, UiBuildError> }
>()("realtime/adapters/bun-build/BunBuild") {
  static readonly layer = Layer.succeed(BunBuild, { build: runBuild })
}
