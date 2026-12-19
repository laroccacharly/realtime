import { Clock, Effect, Match, Option, Ref } from "effect"

import type { SessionErrorRecord } from "#shared"
import { type ActiveBridge, nowIso, type SessionIo } from "./bridge.ts"
import { decodeOpenRouterEvent, isFatalErrorCode, type OpenRouterServerEvent } from "./codec.ts"
import {
  addUsage,
  cancelToolCalls,
  interruptActiveAssistant,
  markNewVoiceTurn,
  type PendingToolCall,
  queuePendingToolCall,
  resolveResponseToolCalls,
  setSessionCost,
  toToolCallRecord,
} from "./session-state.ts"
import {
  recordAudioDelta,
  recordFrameHandleMs,
  summarizeAudioTurn,
} from "./telemetry.ts"
import { runToolsAndReply } from "./tool-runner.ts"
import { upsertAndSendTranscript } from "./transcript.ts"

const optionalAudioStart = (audioStartMs?: number): { readonly audioStartMs?: number } => {
  if (audioStartMs === undefined) return {}
  return { audioStartMs: Math.round(audioStartMs) }
}

const optionalFullText = (text?: string): { readonly fullText?: string } => {
  if (text === undefined) return {}
  return { fullText: text }
}

type EventOf<T extends OpenRouterServerEvent["type"]> = Extract<OpenRouterServerEvent, { readonly type: T }>

const onOpenrouterSessionCost = Effect.fn("realtime.onOpenrouterSessionCost")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"openrouter.session.cost">,
): Effect.fn.Return<void> {
  const usage = yield* Ref.updateAndGet(bridge.stateRef, (state) =>
    setSessionCost(state, ev.cost_dollars),
  ).pipe(Effect.map((state) => state.usage))
  yield* io.store.updateUsage(bridge.sessionId, usage)
  yield* io.sendToClient({ type: "usage.updated", usage })
})

const onInputAudioBufferSpeechStarted = Effect.fn("realtime.onInputAudioBufferSpeechStarted")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"input_audio_buffer.speech_started">,
): Effect.fn.Return<void> {
  const interrupted = yield* Ref.modify(bridge.stateRef, (state) => {
    const next = interruptActiveAssistant(state)
    return [next.interrupted, next.state] as const
  })
  if (Option.isSome(interrupted)) {
    yield* io.store.upsertTranscript(
      bridge.sessionId,
      interrupted.value.seq,
      interrupted.value.item,
    )
    yield* io.sendToClient({ type: "transcript.item", item: interrupted.value.item })
  }
  yield* io.sendToClient({
    type: "speech.started",
    ...optionalAudioStart(ev.audio_start_ms),
  })
})

const onInputAudioBufferCommitted = Effect.fn("realtime.onInputAudioBufferCommitted")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"input_audio_buffer.committed">,
  timestamp: string,
): Effect.fn.Return<void> {
  yield* Ref.update(bridge.stateRef, markNewVoiceTurn)
  if (ev.item_id === undefined) return
  // An empty user item marks the voice turn; a later transcript fills it in.
  yield* upsertAndSendTranscript(io, bridge, {
    id: ev.item_id,
    role: "user",
    delta: "",
    status: "done",
    timestamp,
  })
})

const onResponseFunctionCallArgumentsDone = Effect.fn("realtime.onResponseFunctionCallArgumentsDone")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"response.function_call_arguments.done">,
  timestamp: string,
): Effect.fn.Return<void> {
  const current = yield* Ref.get(bridge.stateRef)
  const responseId =
    ev.response_id ?? Option.getOrElse(current.activeResponseId, () => "")
  const pending: PendingToolCall = {
    callId: ev.call_id,
    responseId,
    name: ev.name,
    argumentsJson: ev.arguments,
    createdAt: timestamp,
  }
  yield* Ref.update(bridge.stateRef, (state) => queuePendingToolCall(state, pending))
})

const onOpenrouterToolCallCancelled = Effect.fn("realtime.onOpenrouterToolCallCancelled")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"openrouter.tool_call.cancelled">,
  timestamp: string,
): Effect.fn.Return<void> {
  yield* Ref.update(bridge.stateRef, (state) => cancelToolCalls(state, ev.call_ids))
  for (const callId of ev.call_ids) {
    const record = toToolCallRecord(
      { callId, responseId: "", name: "cancelled", argumentsJson: "{}", createdAt: timestamp },
      "cancelled",
      Option.none(),
      Option.some(timestamp),
    )
    yield* io.sendToClient({ type: "tool.call", call: record })
  }
})

const onResponseDone = Effect.fn("realtime.onResponseDone")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"response.done">,
  timestamp: string,
): Effect.fn.Return<void> {
  const usageOption = ev.response.usage ?? Option.none()
  const result = yield* Ref.modify(bridge.stateRef, (state) => {
    const nextUsage = addUsage(state.usage, usageOption)
    const resolved = resolveResponseToolCalls(
      { ...state, usage: nextUsage, activeResponseId: Option.none() },
      ev.response.id,
      ev.response.status,
    )
    return [
      {
        usage: nextUsage,
        runnable: resolved.runnable,
        dropped: resolved.dropped,
        turnGeneration: resolved.state.turnGeneration,
      },
      resolved.state,
    ] as const
  })
  yield* io.store.updateUsage(bridge.sessionId, result.usage)
  yield* io.sendToClient({ type: "usage.updated", usage: result.usage })

  for (const dropped of result.dropped) {
    const record = toToolCallRecord(dropped, "cancelled", Option.none(), Option.some(timestamp))
    yield* io.store.upsertToolCall(bridge.sessionId, record)
    yield* io.sendToClient({ type: "tool.call", call: record })
  }

  if (result.runnable.length > 0) {
    yield* runToolsAndReply(io, bridge, result.runnable, result.turnGeneration).pipe(
      Effect.forkIn(bridge.scope),
    )
  }
})

const onError = Effect.fn("realtime.onError")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  ev: EventOf<"error">,
  timestamp: string,
): Effect.fn.Return<void> {
  const code = ev.error.code ?? Option.none()
  const record: SessionErrorRecord = {
    code,
    message: ev.error.message,
    param: ev.error.param ?? Option.none(),
    fatal: isFatalErrorCode(code),
    retryable: ev.error.retryable ?? Option.none(),
    createdAt: timestamp,
  }
  yield* io.store.recordError(bridge.sessionId, record)
  yield* io.sendToClient({ type: "error", error: record })
})

export const handleParsedEvent = Effect.fn("realtime.handleParsedEvent")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  event: OpenRouterServerEvent,
  timestamp: string,
): Effect.fn.Return<void> {
  yield* Match.value(event).pipe(
    Match.when({ type: "openrouter.keepalive" }, () => Effect.void),
    Match.when({ type: "openrouter.session.cost" }, (ev) => onOpenrouterSessionCost(io, bridge, ev)),
    Match.when({ type: "unknown" }, () => Effect.void),
    Match.when({ type: "input_audio_buffer.speech_started" }, (ev) => onInputAudioBufferSpeechStarted(io, bridge, ev)),
    Match.when({ type: "input_audio_buffer.speech_stopped" }, () =>
      io.sendToClient({ type: "speech.stopped" }),
    ),
    Match.when({ type: "input_audio_buffer.committed" }, (ev) => onInputAudioBufferCommitted(io, bridge, ev, timestamp)),
    Match.when({ type: "conversation.item.input_audio_transcription.delta" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "user",
        delta: ev.delta,
        status: "streaming",
        timestamp,
      }),
    ),
    Match.when({ type: "conversation.item.input_audio_transcription.completed" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "user",
        fullText: ev.transcript,
        status: "done",
        timestamp,
      }),
    ),
    Match.when({ type: "response.created" }, (ev) =>
      Ref.update(bridge.stateRef, (state) => ({
        ...markNewVoiceTurn(state),
        activeResponseId: Option.some(ev.response.id),
      })),
    ),
    Match.when({ type: "response.output_audio.delta" }, (ev) =>
      Effect.gen(function* () {
        const sentAtMs = yield* Clock.currentTimeMillis
        yield* Ref.update(bridge.stateRef, (state) => ({
          ...state,
          activeAssistantItemId: Option.some(ev.item_id),
        }))
        yield* Ref.update(bridge.telemetryRef, (telemetry) =>
          recordAudioDelta(telemetry, ev.item_id, ev.delta, sentAtMs),
        )
        yield* io.sendToClient({
          type: "audio.delta",
          itemId: ev.item_id,
          delta: ev.delta,
          sentAtMs,
        })
      }),
    ),
    Match.when({ type: "response.output_audio.done" }, (ev) =>
      Effect.gen(function* () {
        yield* io.sendToClient({ type: "audio.done", itemId: ev.item_id })
        const telemetry = yield* Ref.get(bridge.telemetryRef)
        const summary = summarizeAudioTurn(telemetry, ev.item_id)
        if (Option.isSome(summary)) {
          yield* Effect.logInfo("audio.turn").pipe(
            Effect.annotateLogs({
              sessionId: bridge.sessionId,
              model: bridge.model,
              ...summary.value,
            }),
          )
        }
      }),
    ),
    Match.when({ type: "response.output_audio_transcript.delta" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "assistant",
        delta: ev.delta,
        status: "streaming",
        timestamp,
      }),
    ),
    Match.when({ type: "response.output_text.delta" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "assistant",
        delta: ev.delta,
        status: "streaming",
        timestamp,
      }),
    ),
    Match.when({ type: "response.output_audio_transcript.done" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "assistant",
        ...optionalFullText(ev.transcript),
        status: "done",
        timestamp,
      }),
    ),
    Match.when({ type: "response.output_text.done" }, (ev) =>
      upsertAndSendTranscript(io, bridge, {
        id: ev.item_id,
        role: "assistant",
        ...optionalFullText(ev.text),
        status: "done",
        timestamp,
      }),
    ),
    Match.when({ type: "response.function_call_arguments.done" }, (ev) => onResponseFunctionCallArgumentsDone(io, bridge, ev, timestamp)),
    Match.when({ type: "openrouter.tool_call.cancelled" }, (ev) => onOpenrouterToolCallCancelled(io, bridge, ev, timestamp)),
    Match.when({ type: "response.done" }, (ev) => onResponseDone(io, bridge, ev, timestamp)),
    Match.when({ type: "error" }, (ev) => onError(io, bridge, ev, timestamp)),
    Match.exhaustive,
  )
})

export const handleOpenRouterFrame = Effect.fnUntraced(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  rawJson: string,
): Effect.fn.Return<void> {
  const startedAtMs = yield* Clock.currentTimeMillis
  const { eventType, event } = decodeOpenRouterEvent(rawJson)
  yield* io.emitRaw("in", eventType, rawJson)
  const timestamp = yield* nowIso
  yield* handleParsedEvent(io, bridge, event, timestamp)
  const finishedAtMs = yield* Clock.currentTimeMillis
  yield* Ref.update(bridge.telemetryRef, (telemetry) =>
    recordFrameHandleMs(telemetry, finishedAtMs - startedAtMs),
  )
})
