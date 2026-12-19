import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

import { MissingApiKeyError, OpenRouterModelsError, SessionNotFoundError } from "./errors.ts"
import { Health, RealtimeModel, SessionDetail, SessionSummary } from "./model.ts"

const SessionsQuery = Schema.Struct({
  limit: Schema.FiniteFromString.pipe(Schema.optionalKey),
})

export class RealtimeApi extends HttpApi.make("realtime").add(
  HttpApiGroup.make("realtime").add(
    HttpApiEndpoint.get("health", "/api/health", {
      success: Health,
    }),
    HttpApiEndpoint.get("models", "/api/models", {
      success: Schema.Array(RealtimeModel),
      error: [
        MissingApiKeyError.pipe(HttpApiSchema.status(503)),
        OpenRouterModelsError.pipe(HttpApiSchema.status(502)),
      ],
    }),
    HttpApiEndpoint.get("listSessions", "/api/sessions", {
      query: SessionsQuery,
      success: Schema.Array(SessionSummary),
    }),
    HttpApiEndpoint.get("getSession", "/api/sessions/:id", {
      params: { id: Schema.String },
      success: SessionDetail,
      error: SessionNotFoundError.pipe(HttpApiSchema.status(404)),
    }),
  ),
) {}
