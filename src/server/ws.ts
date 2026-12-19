import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

import { WS_SESSION_PATH } from "#shared"
import { runClientSession } from "../realtime/index.ts"
import { ActiveSessionCounter } from "./handlers.ts"

const handleWsUpgrade = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const activeCount = yield* ActiveSessionCounter
  const socket = yield* request.upgrade
  yield* runClientSession(socket, activeCount)
  return HttpServerResponse.empty()
}).pipe(
  Effect.catch((error) =>
    Effect.logError("WebSocket session failed", error).pipe(
      Effect.as(HttpServerResponse.text("WebSocket upgrade failed", { status: 400 })),
    ),
  ),
)

export const wsRoutes = HttpRouter.addAll([
  HttpRouter.route("GET", WS_SESSION_PATH, handleWsUpgrade),
])
