import { Config, Context, Effect, Layer, Redacted } from "effect"
import { Keyring, secret } from "effect-lib/credentials"

import { MissingApiKeyError } from "#shared"
import {
  MISSING_KEY_HINT,
  OPENROUTER_API_KEY_SECRET,
  OPENROUTER_DEFAULT_ORIGIN,
  OPENROUTER_URL_ENV,
} from "../constants.ts"

export const ApiKey = secret(OPENROUTER_API_KEY_SECRET, { label: "OpenRouter API key" })

export const resolveApiKey = Effect.gen(function* () {
  const key = yield* ApiKey.resolve.pipe(
    Effect.mapError((error) => {
      if (error.reason === "missing") {
        return new MissingApiKeyError({ message: MISSING_KEY_HINT })
      }
      return new MissingApiKeyError({ message: error.message })
    }),
  )
  return Redacted.value(key)
})

export const hasApiKey = resolveApiKey.pipe(
  Effect.as(true),
  Effect.catchTag("MissingApiKeyError", () => Effect.succeed(false)),
)

export interface OpenRouterConfigShape {
  readonly origin: string
}

export class OpenRouterConfig extends Context.Service<OpenRouterConfig, OpenRouterConfigShape>()(
  "realtime/realtime/credentials/OpenRouterConfig",
) {
  static readonly layer: Layer.Layer<OpenRouterConfig> = Layer.effect(
    OpenRouterConfig,
    Effect.gen(function* () {
      const origin = yield* Config.String(OPENROUTER_URL_ENV).pipe(
        Config.withDefault(OPENROUTER_DEFAULT_ORIGIN),
        Effect.orDie,
      )
      return OpenRouterConfig.of({ origin })
    }),
  )
}

export { Keyring }
