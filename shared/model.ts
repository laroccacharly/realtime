import { Effect, Schema } from "effect"

export const OutputModality = Schema.Literals(["audio", "text"])
export type OutputModality = typeof OutputModality.Type

export const TurnDetectionMode = Schema.Literals(["server_vad", "semantic_vad", "manual"])
export type TurnDetectionMode = typeof TurnDetectionMode.Type

export const ModelCapabilities = Schema.Struct({
  outputModalities: Schema.Array(OutputModality),
  turnDetectionModes: Schema.Array(TurnDetectionMode),
  voices: Schema.Array(Schema.String),
  defaultVoice: Schema.String,
  supportsTools: Schema.Boolean,
  autoContinueAfterTool: Schema.Boolean,
  supportsCancel: Schema.Boolean,
  supportsTruncate: Schema.Boolean,
  supportsTemperature: Schema.Boolean,
  supportsTextInput: Schema.Boolean,
  supportsImageInput: Schema.Boolean,
  supportsInputTranscription: Schema.Boolean,
  hasOutputTranscript: Schema.Boolean,
  configureOnce: Schema.Boolean,
  commitStartsResponse: Schema.Boolean,
})
export type ModelCapabilities = typeof ModelCapabilities.Type

export const RealtimeModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  inputModalities: Schema.Array(Schema.String),
  outputModalities: Schema.Array(Schema.String),
  capabilities: ModelCapabilities,
})
export type RealtimeModel = typeof RealtimeModel.Type

export const SessionSettings = Schema.Struct({
  model: Schema.String,
  instructions: Schema.String,
  voice: Schema.String,
  outputModality: OutputModality,
  turnDetection: TurnDetectionMode,
  temperature: Schema.Finite,
  toolsEnabled: Schema.Boolean,
})
export type SessionSettings = typeof SessionSettings.Type

export const SessionUsage = Schema.Struct({
  inputTokens: Schema.Int,
  outputTokens: Schema.Int,
  totalTokens: Schema.Int,
  inputAudioTokens: Schema.Int,
  inputTextTokens: Schema.Int,
  inputImageTokens: Schema.Int,
  outputAudioTokens: Schema.Int,
  outputTextTokens: Schema.Int,
  // Running session cost OpenRouter reports in `openrouter.session.cost`.
  costDollars: Schema.Finite.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
})
export type SessionUsage = typeof SessionUsage.Type

export const emptyUsage = (): SessionUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  inputAudioTokens: 0,
  inputTextTokens: 0,
  inputImageTokens: 0,
  outputAudioTokens: 0,
  outputTextTokens: 0,
  costDollars: 0,
})

export const TranscriptRole = Schema.Literals(["user", "assistant"])
export type TranscriptRole = typeof TranscriptRole.Type

export const TranscriptStatus = Schema.Literals(["streaming", "done", "interrupted"])
export type TranscriptStatus = typeof TranscriptStatus.Type

export const TranscriptItem = Schema.Struct({
  id: Schema.String,
  role: TranscriptRole,
  text: Schema.String,
  status: TranscriptStatus,
  imageAttached: Schema.Boolean,
  createdAt: Schema.String,
})
export type TranscriptItem = typeof TranscriptItem.Type

export const ToolCallStatus = Schema.Literals(["running", "completed", "cancelled", "failed"])
export type ToolCallStatus = typeof ToolCallStatus.Type

export const ToolCallRecord = Schema.Struct({
  callId: Schema.String,
  name: Schema.String,
  argumentsJson: Schema.String,
  outputJson: Schema.Option(Schema.String),
  status: ToolCallStatus,
  createdAt: Schema.String,
  completedAt: Schema.Option(Schema.String),
})
export type ToolCallRecord = typeof ToolCallRecord.Type

export const SessionErrorRecord = Schema.Struct({
  code: Schema.Option(Schema.String),
  message: Schema.String,
  param: Schema.Option(Schema.String),
  fatal: Schema.Boolean,
  retryable: Schema.Option(Schema.Boolean),
  createdAt: Schema.String,
})
export type SessionErrorRecord = typeof SessionErrorRecord.Type

export const RawEventDirection = Schema.Literals(["in", "out"])
export type RawEventDirection = typeof RawEventDirection.Type

export const RawEventEntry = Schema.Struct({
  id: Schema.String,
  direction: RawEventDirection,
  eventType: Schema.String,
  timestamp: Schema.String,
  payload: Schema.String,
})
export type RawEventEntry = typeof RawEventEntry.Type

export const SessionSummary = Schema.Struct({
  id: Schema.String,
  model: Schema.String,
  settings: SessionSettings,
  startedAt: Schema.String,
  endedAt: Schema.Option(Schema.String),
  closeCode: Schema.Option(Schema.Int),
  closeReason: Schema.Option(Schema.String),
  usage: SessionUsage,
  transcriptCount: Schema.Int,
  toolCallCount: Schema.Int,
  errorCount: Schema.Int,
})
export type SessionSummary = typeof SessionSummary.Type

export const SessionDetail = Schema.Struct({
  session: SessionSummary,
  transcripts: Schema.Array(TranscriptItem),
  toolCalls: Schema.Array(ToolCallRecord),
  errors: Schema.Array(SessionErrorRecord),
})
export type SessionDetail = typeof SessionDetail.Type

export const Health = Schema.Struct({
  ok: Schema.Boolean,
  hasApiKey: Schema.Boolean,
  activeSessions: Schema.Int,
})
export type Health = typeof Health.Type
