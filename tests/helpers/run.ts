import { BunServices, BunSocket } from "@effect/platform-bun"
import { Effect, Layer, type Scope } from "effect"
import { FetchHttpClient } from "effect/http"

export const TestServices = Layer.mergeAll(
  BunServices.layer,
  FetchHttpClient.layer,
  BunSocket.layerWebSocketConstructor,
)
export type TestServices = Layer.Success<typeof TestServices>

// Runs an Effect test body inside a managed scope, providing Bun platform, HTTP, and WS services.
// oxlint-disable-next-line ts-lint/no-run-promise
export const runTest = <A, E>(body: Effect.Effect<A, E, TestServices | Scope.Scope>): Promise<A> =>
  body.pipe(Effect.scoped, Effect.provide(TestServices), Effect.runPromise)
