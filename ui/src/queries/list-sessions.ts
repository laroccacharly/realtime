import { Effect, Schema } from "effect"
import { Query } from "effect/ui"

import { RealtimeClient, SessionSummary } from "#shared"
import { QUERY_STALE_TIME, SESSIONS_POLL_INTERVAL } from "../constants.ts"
import { UiRequestError } from "../errors.ts"

export class ListSessions extends Query.Service<ListSessions>()("realtime/ListSessions", {
  success: Schema.Array(SessionSummary),
  error: UiRequestError,
  staleTime: QUERY_STALE_TIME,
  refetchInterval: SESSIONS_POLL_INTERVAL,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      return () =>
        client.listSessions().pipe(
          Effect.mapError((error) => new UiRequestError({ endpoint: "/api/sessions", message: error.message })),
        )
    }),
  )
}
