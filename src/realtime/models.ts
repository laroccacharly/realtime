import { Array, Context, Duration, Effect, Exit, Layer, Option, Order, pipe, Schema, String } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

import {
  DEFAULT_MODEL,
  type MissingApiKeyError,
  OpenRouterModelsError,
  type RealtimeModel,
} from "#shared"
import {
  MODELS_CACHE_TTL,
  OPENAI_REALTIME_EVENT_SCHEMA,
  OPENROUTER_MODELS_PATH,
  OPENROUTER_TITLE,
} from "../constants.ts"
import { capabilitiesFor } from "./model-rules.ts"
import { Keyring, OpenRouterConfig, resolveApiKey } from "./credentials.ts"

const Modality = Schema.Struct({ type: Schema.String })
const Endpoint = Schema.Struct({ event_schema: Schema.String })

const RawModel = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  description: Schema.String.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
  input_modalities: Modality.pipe(Schema.Array),
  output_modalities: Modality.pipe(Schema.Array),
  endpoints: Endpoint.pipe(Schema.Array),
})
type RawModel = typeof RawModel.Type

const ModelsResponse = Schema.Struct({
  data: Schema.Array(RawModel),
})

const modalityTypes = (modalities: ReadonlyArray<typeof Modality.Type>): ReadonlyArray<string> =>
  Array.map(modalities, (modality) => modality.type)

// Native-protocol models (GPT-Live, Scribe, Inworld) need their own event codecs.
export const speaksOpenAiRealtime = (raw: RawModel): boolean =>
  Array.some(raw.endpoints, (endpoint) => endpoint.event_schema === OPENAI_REALTIME_EVENT_SCHEMA)

const optionalDescription = (
  description?: Option.Option<string>,
): { readonly description?: string } => {
  if (description === undefined || Option.isNone(description)) return {}
  return { description: description.value }
}

const toRealtimeModel = (raw: RawModel): RealtimeModel => {
  const inputModalities = modalityTypes(raw.input_modalities)
  const outputModalities = modalityTypes(raw.output_modalities)
  const capabilities = capabilitiesFor(raw.id, inputModalities, outputModalities)
  return {
    id: raw.id,
    name: raw.name ?? raw.id,
    ...optionalDescription(raw.description),
    inputModalities,
    outputModalities,
    capabilities,
  }
}

const modelOrder = Order.make<RealtimeModel>((left, right) => {
  if (left.id === DEFAULT_MODEL && right.id !== DEFAULT_MODEL) return -1
  if (right.id === DEFAULT_MODEL && left.id !== DEFAULT_MODEL) return 1
  return Order.String(left.id, right.id)
})

export const normalizeRealtimeModels = (
  rawModels: ReadonlyArray<RawModel>,
): ReadonlyArray<RealtimeModel> =>
  pipe(
    rawModels,
    Array.filter(speaksOpenAiRealtime),
    Array.map(toRealtimeModel),
    Array.sort(modelOrder),
  )

const ErrorEnvelope = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.Struct({ message: Schema.String }),
  }),
)

export interface OpenRouterModelsShape {
  readonly list: Effect.Effect<
    ReadonlyArray<RealtimeModel>,
    MissingApiKeyError | OpenRouterModelsError
  >
}

const modelsCacheTtl = <A, E>(exit: Exit.Exit<A, E>): Duration.Input => {
  if (Exit.isSuccess(exit)) return MODELS_CACHE_TTL
  return Duration.zero
}

export class OpenRouterModels extends Context.Service<OpenRouterModels, OpenRouterModelsShape>()(
  "realtime/realtime/models/OpenRouterModels",
) {
  static readonly layer: Layer.Layer<
    OpenRouterModels,
    never,
    HttpClient.HttpClient | Keyring | OpenRouterConfig
  > = Layer.effect(
    OpenRouterModels,
    Effect.gen(function* () {
      const config = yield* OpenRouterConfig
      const keyring = yield* Keyring
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl(config.origin)),
      )

      const fetchList: OpenRouterModelsShape["list"] = Effect.gen(function* () {
        const apiKey = yield* resolveApiKey.pipe(Effect.provideService(Keyring, keyring))
        const response = yield* HttpClientRequest.get(OPENROUTER_MODELS_PATH).pipe(
          HttpClientRequest.bearerToken(apiKey),
          HttpClientRequest.setHeaders({ "X-OpenRouter-Title": OPENROUTER_TITLE }),
          http.execute,
          Effect.mapError(
            (error) =>
              new OpenRouterModelsError({
                message: `Could not fetch realtime models from OpenRouter: ${error.message}`,
              }),
          ),
        )

        if (response.status < 200 || response.status >= 300) {
          const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
          const parsed = Schema.decodeOption(ErrorEnvelope)(text)
          const detail = Option.match(parsed, {
            onNone: () => String.takeLeft(text, 300),
            onSome: (body) => body.error.message,
          })
          return yield* new OpenRouterModelsError({
            message: `OpenRouter models request failed (HTTP ${response.status}): ${detail}`,
          })
        }

        const body = yield* response.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ModelsResponse)),
          Effect.mapError(
            (error) =>
              new OpenRouterModelsError({
                message: `Invalid realtime models response from OpenRouter: ${error.message}`,
              }),
          ),
        )

        return normalizeRealtimeModels(body.data)
      })

      // A failure (no key yet, OpenRouter down) is not cached, so the next request retries.
      const list = yield* Effect.cachedWithTTL(fetchList, modelsCacheTtl)

      return OpenRouterModels.of({ list })
    }),
  )
}
