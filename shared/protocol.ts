import { Schema } from "effect"

import {
  RawEventEntry,
  SessionErrorRecord,
  SessionSettings,
  SessionUsage,
  ToolCallRecord,
  TranscriptItem,
} from "./model.ts"

// What the browser's player saw, so the server log shows playback problems on a device we cannot watch.
export const PlaybackReport = Schema.Struct({
  reason: Schema.String,
  userAgent: Schema.String,
  contextState: Schema.String,
  contextStates: Schema.Array(Schema.String),
  sampleRate: Schema.Finite,
  baseLatencyMs: Schema.Finite,
  outputLatencyMs: Schema.Finite,
  contextTimeSec: Schema.Finite,
  receivedSec: Schema.Finite,
  playedSec: Schema.Finite,
  queuedSec: Schema.Finite,
  stoppedSec: Schema.Finite,
  stops: Schema.Int,
  chunks: Schema.Int,
  opusChunks: Schema.optionalKey(Schema.Int),
  underruns: Schema.Int,
  prebufferMs: Schema.Int,
  maxChunkGapMs: Schema.Int,
  maxTransitJitterMs: Schema.Int,
})
export type PlaybackReport = typeof PlaybackReport.Type

export const ClientMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("session.start"),
    settings: SessionSettings,
    playbackCodec: Schema.optionalKey(Schema.Literal("opus")),
  }),
  Schema.Struct({ type: Schema.Literal("session.update"), settings: SessionSettings }),
  Schema.Struct({ type: Schema.Literal("session.stop") }),
  Schema.Struct({ type: Schema.Literal("audio.append"), audio: Schema.String }),
  Schema.Struct({ type: Schema.Literal("audio.commit") }),
  Schema.Struct({ type: Schema.Literal("audio.clear") }),
  Schema.Struct({ type: Schema.Literal("text.send"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("image.send"),
    dataUrl: Schema.String,
    text: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("response.create") }),
  Schema.Struct({ type: Schema.Literal("response.cancel") }),
  Schema.Struct({
    type: Schema.Literal("playback.truncate"),
    itemId: Schema.String,
    audioEndMs: Schema.Int,
  }),
  Schema.Struct({ type: Schema.Literal("playback.report"), report: PlaybackReport }),
])
export type ClientMessage = typeof ClientMessage.Type

export const ServerMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("session.started"),
    sessionId: Schema.String,
    model: Schema.String,
    settings: SessionSettings,
    startedAt: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("session.updated"),
    settings: SessionSettings,
  }),
  Schema.Struct({
    type: Schema.Literal("session.closed"),
    sessionId: Schema.String,
    code: Schema.Int,
    reason: Schema.String,
    usage: SessionUsage,
  }),
  Schema.Struct({
    type: Schema.Literal("transcript.item"),
    item: TranscriptItem,
  }),
  Schema.Struct({
    type: Schema.Literal("audio.delta"),
    itemId: Schema.String,
    delta: Schema.String,
    sentAtMs: Schema.optionalKey(Schema.Finite),
    opus: Schema.optionalKey(Schema.Struct({ skip: Schema.Int, samples: Schema.Int })),
  }),
  Schema.Struct({
    type: Schema.Literal("audio.done"),
    itemId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("speech.started"),
    audioStartMs: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    type: Schema.Literal("speech.stopped"),
  }),
  Schema.Struct({
    type: Schema.Literal("tool.call"),
    call: ToolCallRecord,
  }),
  Schema.Struct({
    type: Schema.Literal("usage.updated"),
    usage: SessionUsage,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    error: SessionErrorRecord,
  }),
  Schema.Struct({
    type: Schema.Literal("raw.event"),
    event: RawEventEntry,
  }),
])
export type ServerMessage = typeof ServerMessage.Type

export const ClientMessageJson = ClientMessage.pipe(Schema.toCodecJson, Schema.fromJsonString)
export const ServerMessageJson = ServerMessage.pipe(Schema.toCodecJson, Schema.fromJsonString)

export const encodeClientMessage = Schema.encodeSync(ClientMessageJson)
export const decodeClientMessage = Schema.decodeUnknownEffect(ClientMessageJson)
export const encodeServerMessage = Schema.encodeSync(ServerMessageJson)
export const decodeServerMessage = Schema.decodeUnknownEffect(ServerMessageJson)
