import { Effect } from "effect"
import { Query } from "effect/ui"

import { Health, RealtimeClient } from "#shared"
import { HEALTH_POLL_INTERVAL, QUERY_STALE_TIME } from "../constants.ts"
import { UiRequestError } from "../errors.ts"

export class GetHealth extends Query.Service<GetHealth>()("realtime/GetHealth", {
  success: Health,
  error: UiRequestError,
  staleTime: QUERY_STALE_TIME,
  refetchInterval: HEALTH_POLL_INTERVAL,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      return () =>
        client.health.pipe(
          Effect.mapError((error) => new UiRequestError({ endpoint: "/api/health", message: error.message })),
        )
    }),
  )
}
