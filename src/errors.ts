import { Schema } from "effect"

export const FORBIDDEN_HOST_MESSAGE = "Host header is neither loopback nor the tailnet"
export const CROSS_ORIGIN_MESSAGE = "Cross-origin requests are not allowed"

export class OpusEncoderError extends Schema.TaggedError<OpusEncoderError, { readonly brand: unique symbol }>()("OpusEncoderError", {
  cause: Schema.Defect(),
}) {}

export class UiBuildError extends Schema.TaggedError<
  UiBuildError,
  { readonly brand: unique symbol }
>()("UiBuildError", {
  entry: Schema.String,
  logs: Schema.String,
}) {}

export class OpenRouterConnectionError extends Schema.TaggedError<
  OpenRouterConnectionError,
  { readonly brand: unique symbol }
>()("OpenRouterConnectionError", {
  message: Schema.String,
  code: Schema.optionalKey(Schema.Int),
}) {}

export class MicrophoneError extends Schema.TaggedError<
  MicrophoneError,
  { readonly brand: unique symbol }
>()("MicrophoneError", {
  message: Schema.String,
}) {}

export class SpeakerError extends Schema.TaggedError<
  SpeakerError,
  { readonly brand: unique symbol }
>()("SpeakerError", {
  message: Schema.String,
}) {}

export class ToolExecutionError extends Schema.TaggedError<
  ToolExecutionError,
  { readonly brand: unique symbol }
>()("ToolExecutionError", {
  tool: Schema.String,
  message: Schema.String,
}) {}

export class DatabaseMigrationError extends Schema.TaggedError<
  DatabaseMigrationError,
  { readonly brand: unique symbol }
>()("DatabaseMigrationError", {
  message: Schema.String,
}) {}
