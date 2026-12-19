import { Context, Effect, Layer, Ref } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { RealtimeApi } from "#shared"
import { SessionStore } from "../db/index.ts"
import { Keyring, OpenRouterModels, hasApiKey } from "../realtime/index.ts"

export class ActiveSessionCounter extends Context.Service<
  ActiveSessionCounter,
  Ref.Ref<number>
>()("realtime/server/handlers/ActiveSessionCounter") {
  static readonly layer = Layer.effect(ActiveSessionCounter, Ref.make(0))
}

export const realtimeHandlers = HttpApiBuilder.group(
  RealtimeApi,
  "realtime",
  Effect.fn("server.handlers.realtime")(function* (handlers) {
    const models = yield* OpenRouterModels
    const store = yield* SessionStore
    const keyring = yield* Keyring
    const activeCount = yield* ActiveSessionCounter

    return handlers
      .handle("health", () =>
        Effect.gen(function* () {
          const [keyPresent, activeSessions] = yield* Effect.all(
            [hasApiKey.pipe(Effect.provideService(Keyring, keyring)), Ref.get(activeCount)],
            { concurrency: 2 },
          )
          return {
            ok: true,
            hasApiKey: keyPresent,
            activeSessions,
          }
        }),
      )
      .handle("models", () => models.list)
      .handle("listSessions", ({ query }) => store.listSessions(query.limit))
      .handle("getSession", ({ params }) => store.getSession(params.id))
  }),
)
