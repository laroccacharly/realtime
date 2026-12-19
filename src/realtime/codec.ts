import { Array, Number, Option, Predicate, Record, Schema, String } from "effect"

import { MAX_RAW_PAYLOAD_PREVIEW } from "../constants.ts"

const FATAL_ERROR_CODES: ReadonlyArray<string> = [
  "client_frame_rejected",
  "provider_closed",
  "provider_unavailable",
  "relay_error",
  "authorization_unavailable",
  "server_restart",
  "idle_timeout",
  "max_session_duration",
  "reservation_expired",
  "session_limit_reached",
  "budget_exhausted",
  "access_revoked",
  "rate_limited",
]

export const isFatalErrorCode = (code: Option.Option<string>): boolean =>
  Option.match(code, {
    onNone: () => false,
    onSome: (value) => Array.contains(FATAL_ERROR_CODES, value),
  })

const BaseEvent = Schema.Struct({
  type: Schema.String,
})

const UsageDetails = Schema.Struct({
  audio_tokens: Schema.optionalKey(Schema.Finite),
  text_tokens: Schema.optionalKey(Schema.Finite),
  image_tokens: Schema.optionalKey(Schema.Finite),
})

const UsagePayload = Schema.Struct({
  input_tokens: Schema.optionalKey(Schema.Finite),
  output_tokens: Schema.optionalKey(Schema.Finite),
  total_tokens: Schema.optionalKey(Schema.Finite),
  input_token_details: Schema.optionalKey(UsageDetails),
  output_token_details: Schema.optionalKey(UsageDetails),
})
export type OpenRouterUsagePayload = typeof UsagePayload.Type

const SpeechStartedEvent = Schema.Struct({
  type: Schema.Literal("input_audio_buffer.speech_started"),
  audio_start_ms: Schema.optionalKey(Schema.Finite),
  item_id: Schema.optionalKey(Schema.String),
})

const SpeechStoppedEvent = Schema.Struct({
  type: Schema.Literal("input_audio_buffer.speech_stopped"),
  audio_end_ms: Schema.optionalKey(Schema.Finite),
  item_id: Schema.optionalKey(Schema.String),
})

const AudioBufferCommittedEvent = Schema.Struct({
  type: Schema.Literal("input_audio_buffer.committed"),
  item_id: Schema.optionalKey(Schema.String),
})

const InputAudioTranscriptionDeltaEvent = Schema.Struct({
  type: Schema.Literal("conversation.item.input_audio_transcription.delta"),
  item_id: Schema.String,
  delta: Schema.String,
})

const InputAudioTranscriptionCompletedEvent = Schema.Struct({
  type: Schema.Literal("conversation.item.input_audio_transcription.completed"),
  item_id: Schema.String,
  transcript: Schema.String,
})

const ResponseCreatedEvent = Schema.Struct({
  type: Schema.Literal("response.created"),
  response: Schema.Struct({
    id: Schema.String,
    status: Schema.optionalKey(Schema.String),
  }),
})

const ResponseOutputAudioDeltaEvent = Schema.Struct({
  type: Schema.Literal("response.output_audio.delta"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
  delta: Schema.String,
})

const ResponseOutputAudioDoneEvent = Schema.Struct({
  type: Schema.Literal("response.output_audio.done"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
})

const ResponseOutputAudioTranscriptDeltaEvent = Schema.Struct({
  type: Schema.Literal("response.output_audio_transcript.delta"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
  delta: Schema.String,
})

const ResponseOutputAudioTranscriptDoneEvent = Schema.Struct({
  type: Schema.Literal("response.output_audio_transcript.done"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
  transcript: Schema.optionalKey(Schema.String),
})

const ResponseOutputTextDeltaEvent = Schema.Struct({
  type: Schema.Literal("response.output_text.delta"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
  delta: Schema.String,
})

const ResponseOutputTextDoneEvent = Schema.Struct({
  type: Schema.Literal("response.output_text.done"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.String,
  text: Schema.optionalKey(Schema.String),
})

const ResponseFunctionCallArgumentsDoneEvent = Schema.Struct({
  type: Schema.Literal("response.function_call_arguments.done"),
  response_id: Schema.optionalKey(Schema.String),
  item_id: Schema.optionalKey(Schema.String),
  call_id: Schema.String,
  name: Schema.String,
  arguments: Schema.String,
})

const ResponseDoneEvent = Schema.Struct({
  type: Schema.Literal("response.done"),
  response: Schema.Struct({
    id: Schema.String,
    status: Schema.String,
    usage: UsagePayload.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
  }),
})

const OpenRouterToolCallCancelledEvent = Schema.Struct({
  type: Schema.Literal("openrouter.tool_call.cancelled"),
  call_ids: Schema.Array(Schema.String),
})

const OpenRouterSessionCostEvent = Schema.Struct({
  type: Schema.Literal("openrouter.session.cost"),
  cost_dollars: Schema.Finite,
})

const OpenRouterKeepaliveEvent = Schema.Struct({
  type: Schema.Literal("openrouter.keepalive"),
})

const ErrorEvent = Schema.Struct({
  type: Schema.Literal("error"),
  error: Schema.Struct({
    code: Schema.String.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
    message: Schema.String,
    param: Schema.String.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
    retryable: Schema.Boolean.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
    event_id: Schema.String.pipe(Schema.OptionFromNullOr, Schema.optionalKey),
  }),
})

export type OpenRouterServerEvent =
  | typeof SpeechStartedEvent.Type
  | typeof SpeechStoppedEvent.Type
  | typeof AudioBufferCommittedEvent.Type
  | typeof InputAudioTranscriptionDeltaEvent.Type
  | typeof InputAudioTranscriptionCompletedEvent.Type
  | typeof ResponseCreatedEvent.Type
  | typeof ResponseOutputAudioDeltaEvent.Type
  | typeof ResponseOutputAudioDoneEvent.Type
  | typeof ResponseOutputAudioTranscriptDeltaEvent.Type
  | typeof ResponseOutputAudioTranscriptDoneEvent.Type
  | typeof ResponseOutputTextDeltaEvent.Type
  | typeof ResponseOutputTextDoneEvent.Type
  | typeof ResponseFunctionCallArgumentsDoneEvent.Type
  | typeof ResponseDoneEvent.Type
  | typeof OpenRouterToolCallCancelledEvent.Type
  | typeof OpenRouterSessionCostEvent.Type
  | typeof OpenRouterKeepaliveEvent.Type
  | typeof ErrorEvent.Type
  | { readonly type: "unknown"; readonly rawType: string }

const JsonCodec = Schema.fromJsonString(Schema.Json)
const decodeJson = Schema.decodeUnknownOption(JsonCodec)
const encodeJson = Schema.encodeSync(JsonCodec)
const decodeBase = Schema.decodeUnknownOption(BaseEvent)

const EVENT_DECODERS: Readonly<
  Record<string, (value: Schema.Json) => Option.Option<OpenRouterServerEvent>>
> = {
  "input_audio_buffer.speech_started": Schema.decodeUnknownOption(SpeechStartedEvent),
  "input_audio_buffer.speech_stopped": Schema.decodeUnknownOption(SpeechStoppedEvent),
  "input_audio_buffer.committed": Schema.decodeUnknownOption(AudioBufferCommittedEvent),
  "conversation.item.input_audio_transcription.delta": Schema.decodeUnknownOption(
    InputAudioTranscriptionDeltaEvent,
  ),
  "conversation.item.input_audio_transcription.completed": Schema.decodeUnknownOption(
    InputAudioTranscriptionCompletedEvent,
  ),
  "response.created": Schema.decodeUnknownOption(ResponseCreatedEvent),
  "response.output_audio.delta": Schema.decodeUnknownOption(ResponseOutputAudioDeltaEvent),
  "response.output_audio.done": Schema.decodeUnknownOption(ResponseOutputAudioDoneEvent),
  "response.output_audio_transcript.delta": Schema.decodeUnknownOption(
    ResponseOutputAudioTranscriptDeltaEvent,
  ),
  "response.output_audio_transcript.done": Schema.decodeUnknownOption(
    ResponseOutputAudioTranscriptDoneEvent,
  ),
  "response.output_text.delta": Schema.decodeUnknownOption(ResponseOutputTextDeltaEvent),
  "response.output_text.done": Schema.decodeUnknownOption(ResponseOutputTextDoneEvent),
  "response.function_call_arguments.done": Schema.decodeUnknownOption(
    ResponseFunctionCallArgumentsDoneEvent,
  ),
  "response.done": Schema.decodeUnknownOption(ResponseDoneEvent),
  "openrouter.tool_call.cancelled": Schema.decodeUnknownOption(OpenRouterToolCallCancelledEvent),
  "openrouter.session.cost": Schema.decodeUnknownOption(OpenRouterSessionCostEvent),
  "openrouter.keepalive": Schema.decodeUnknownOption(OpenRouterKeepaliveEvent),
  error: Schema.decodeUnknownOption(ErrorEvent),
}

export const decodeOpenRouterEvent = (
  rawJson: string,
): {
  readonly eventType: string
  readonly event: OpenRouterServerEvent
} => {
  const parsed = decodeJson(rawJson)
  if (Option.isNone(parsed)) {
    return { eventType: "invalid_json", event: { type: "unknown", rawType: "invalid_json" } }
  }
  const base = decodeBase(parsed.value)
  if (Option.isNone(base)) {
    return { eventType: "unknown", event: { type: "unknown", rawType: "unknown" } }
  }
  const eventType = base.value.type
  const decoder = EVENT_DECODERS[eventType]
  if (decoder === undefined) {
    return { eventType, event: { type: "unknown", rawType: eventType } }
  }
  const decoded = decoder(parsed.value)
  if (Option.isNone(decoded)) {
    return { eventType, event: { type: "unknown", rawType: eventType } }
  }
  return { eventType, event: decoded.value }
}

const isRedactedKey = (key: string): boolean =>
  key === "audio" || key === "delta" || key === "image_url"

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value)

const redactJson = (value: Schema.Json, key = ""): Schema.Json => {
  if (Predicate.isString(value)) {
    if (value.length > MAX_RAW_PAYLOAD_PREVIEW && isRedactedKey(key)) {
      return `[${key}: ${value.length} chars]`
    }
    return value
  }
  if (Predicate.isNumber(value) || Predicate.isBoolean(value) || Predicate.isNull(value)) {
    return value
  }
  if (isJsonArray(value)) {
    return Array.map(value, (item) => redactJson(item))
  }
  return Record.map(value, (entry, entryKey) => redactJson(entry, entryKey))
}

export const formatRawPayload = (rawJson: string): string =>
  Option.match(decodeJson(rawJson), {
    onNone: () => String.slice(0, MAX_RAW_PAYLOAD_PREVIEW)(rawJson),
    onSome: (parsed) => encodeJson(redactJson(parsed)),
  })

export const encodeAudioAppend = (audioBase64: string): string =>
  encodeJson({ type: "input_audio_buffer.append", audio: audioBase64 })

export const encodeAudioCommit = (): string => encodeJson({ type: "input_audio_buffer.commit" })

export const encodeAudioClear = (): string => encodeJson({ type: "input_audio_buffer.clear" })

export const encodeUserTextItem = (text: string): string =>
  encodeJson({
    type: "conversation.item.create",
    item: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text }],
    },
  })

export const encodeUserImageItem = (dataUrl: string, text?: string): string => {
  const parts: Array<Schema.JsonObject> = [{ type: "input_image", image_url: dataUrl }]
  if (text !== undefined && String.trim(text) !== "") {
    parts.push({ type: "input_text", text })
  }
  return encodeJson({
    type: "conversation.item.create",
    item: {
      type: "message",
      role: "user",
      content: parts,
    },
  })
}

export const encodeFunctionCallOutput = (callId: string, output: string): string =>
  encodeJson({
    type: "conversation.item.create",
    item: {
      type: "function_call_output",
      call_id: callId,
      output,
    },
  })

export const encodeResponseCreate = (): string => encodeJson({ type: "response.create" })

export const encodeResponseCancel = (): string => encodeJson({ type: "response.cancel" })

export const encodeItemTruncate = (itemId: string, audioEndMs: number): string =>
  encodeJson({
    type: "conversation.item.truncate",
    item_id: itemId,
    content_index: 0,
    audio_end_ms: Number.max(0, Math.floor(audioEndMs)),
  })
