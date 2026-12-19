import { Effect, Schema } from "effect"
import { Query } from "effect/ui"

import { RealtimeClient, RealtimeModel } from "#shared"
import { QUERY_STALE_TIME } from "../constants.ts"
import { UiRequestError } from "../errors.ts"

export class ListModels extends Query.Service<ListModels>()("realtime/ListModels", {
  success: Schema.Array(RealtimeModel),
  error: UiRequestError,
  staleTime: QUERY_STALE_TIME,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      return () =>
        client.models.pipe(
          Effect.mapError((error) => new UiRequestError({ endpoint: "/api/models", message: error.message })),
        )
    }),
  )
}
