import { Effect, Option, Schema } from "effect"
import { Query } from "effect/ui"

import { RealtimeClient, SessionDetail } from "#shared"
import { QUERY_STALE_TIME } from "../constants.ts"
import { UiRequestError } from "../errors.ts"

export class GetSession extends Query.Service<GetSession>()("realtime/GetSession", {
  args: { id: Schema.Option(Schema.String) },
  success: Schema.Option(SessionDetail),
  error: UiRequestError,
  staleTime: QUERY_STALE_TIME,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      return ({ id }) => {
        if (Option.isNone(id)) {
          return Effect.succeedNone
        }
        return client.getSession(id.value).pipe(
          Effect.mapBoth({
            onSuccess: Option.some,
            onFailure: (error) =>
              new UiRequestError({ endpoint: `/api/sessions/${id.value}`, message: error.message }),
          }),
        )
      }
    }),
  )
}
