import { Effect, type FileSystem } from "effect"
import { discover } from "effect-lib/portless/client"

import { RealtimeClientError, SERVER_URL_ENV, SERVICE_NAME } from "#shared"
import { SERVER_NOT_RUNNING_HINT } from "../constants.ts"

export const discoverServerUrl: Effect.Effect<
  string,
  RealtimeClientError,
  FileSystem.FileSystem
> = discover(SERVICE_NAME, { overrideEnv: SERVER_URL_ENV }).pipe(
  Effect.mapError(
    () =>
      new RealtimeClientError({
        reason: "unreachable",
        message: SERVER_NOT_RUNNING_HINT,
      }),
  ),
)
