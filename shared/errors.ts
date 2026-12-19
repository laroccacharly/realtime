import { Schema } from "effect"

export class SessionNotFoundError extends Schema.TaggedError<
  SessionNotFoundError,
  { readonly brand: unique symbol }
>()("SessionNotFoundError", {
  id: Schema.String,
  message: Schema.String,
}) {}

export class MissingApiKeyError extends Schema.TaggedError<
  MissingApiKeyError,
  { readonly brand: unique symbol }
>()("MissingApiKeyError", {
  message: Schema.String,
}) {}

export class OpenRouterModelsError extends Schema.TaggedError<
  OpenRouterModelsError,
  { readonly brand: unique symbol }
>()("OpenRouterModelsError", {
  message: Schema.String,
}) {}

const RealtimeClientErrorReason = Schema.Literals([
  "unreachable",
  "socket",
  "protocol",
])

export class RealtimeClientError extends Schema.TaggedError<
  RealtimeClientError,
  { readonly brand: unique symbol }
>()("RealtimeClientError", {
  reason: RealtimeClientErrorReason,
  message: Schema.String,
}) {}
