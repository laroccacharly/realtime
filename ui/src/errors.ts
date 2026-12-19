import { Schema } from "effect"

export class AppElementMissingError extends Schema.TaggedError<
  AppElementMissingError,
  { readonly brand: unique symbol }
>()("AppElementMissingError", {}) {}

export class UiRequestError extends Schema.TaggedError<
  UiRequestError,
  { readonly brand: unique symbol }
>()("UiRequestError", {
  endpoint: Schema.String,
  message: Schema.String,
}) {}

export class BrowserAudioError extends Schema.TaggedError<
  BrowserAudioError,
  { readonly brand: unique symbol }
>()("BrowserAudioError", {
  message: Schema.String,
}) {}
