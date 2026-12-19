import { Effect, Exit, Option, Queue, Ref, Result, Schema, Scope } from "effect"
import { Socket } from "effect/socket"

import type { SessionErrorRecord, SessionSettings } from "#shared"
import { OPENROUTER_CONNECT_TIMEOUT, OPENROUTER_REALTIME_WS_PATH, OPENROUTER_TITLE } from "../constants.ts"
import { DEMO_TOOLS } from "../tools/index.ts"
import { type ActiveBridge, nowIso, type SessionIo } from "./bridge.ts"
import { encodeSessionUpdate, sanitizeSettings } from "./capabilities.ts"
import { capabilitiesFor } from "./model-rules.ts"
import { type Keyring, OpenRouterConfig, resolveApiKey } from "./credentials.ts"
import { initialRuntimeState } from "./session-state.ts"
import { initialSessionTelemetry } from "./telemetry.ts"
import { handleOpenRouterFrame } from "./upstream-events.ts"

// How the client session tracks the bridge this module opens.
export interface UpstreamHooks {
  readonly register: (bridge: ActiveBridge) => Effect.Effect<void>
  readonly onClosed: (code: number, reason: string) => Effect.Effect<void>
}

type UpstreamIo = Effect.Success<ReturnType<typeof openSocketIo>>

const openRouterWsUrl = (origin: string, model: string): string => {
  const url = new URL(OPENROUTER_REALTIME_WS_PATH, origin)
  url.searchParams.set("model", model)
  if (url.protocol === "https:") {
    url.protocol = "wss:"
    return url.href
  }
  url.protocol = "ws:"
  return url.href
}

const closeDetailsFrom = (error: Socket.SocketError): readonly [number, string] => {
  if (Schema.is(Socket.SocketCloseError)(error.reason)) {
    return [error.reason.code, error.reason.closeReason ?? "provider_closed"] as const
  }
  return [1006, error.message] as const
}

const fatalError = (
  code: string,
  message: string,
  retryable: boolean,
  createdAt: string,
): SessionErrorRecord => ({
  code: Option.some(code),
  message,
  param: Option.none(),
  fatal: true,
  retryable: Option.some(retryable),
  createdAt,
})

const openSocketIo = Effect.fn("realtime.openSocketIo")(function* (
  apiKey: string,
  model: string,
  scope: Scope.Scope,
): Effect.fn.Return<
  { readonly pull: Effect.Effect<ReadonlyArray<string>, Socket.SocketError>; readonly writer: Effect.Success<Socket.Socket["writer"]> },
  Socket.SocketError,
  OpenRouterConfig | Socket.WebSocketConstructor
> {
  const config = yield* OpenRouterConfig
  const socket = yield* Socket.makeWebSocket(openRouterWsUrl(config.origin, model), {
    openTimeout: OPENROUTER_CONNECT_TIMEOUT,
    headers: { Authorization: `Bearer ${apiKey}`, "X-OpenRouter-Title": OPENROUTER_TITLE },
  })
  const pull = yield* Socket.readerString(socket).pipe(Scope.provide(scope))
  const writer = yield* socket.writer.pipe(Scope.provide(scope))
  return { pull, writer }
})

// Frames go through one queue, so concurrent senders never interleave writes.
const makeBridge = Effect.fn("realtime.makeBridge")(function* (
  io: SessionIo,
  upstream: UpstreamIo,
  settings: SessionSettings,
  scope: Scope.Closeable,
): Effect.fn.Return<ActiveBridge> {
  const writeQueue = yield* Queue.unbounded<string>()
  yield* Queue.take(writeQueue).pipe(
    Effect.flatMap((frame) => upstream.writer.write(frame).pipe(Effect.ignore)),
    Effect.forever,
    Effect.forkIn(scope),
  )
  return {
    sessionId: yield* io.makeUuid,
    model: settings.model,
    capabilities: capabilitiesFor(settings.model),
    stateRef: yield* Ref.make(initialRuntimeState()),
    telemetryRef: yield* Ref.make(initialSessionTelemetry()),
    settingsRef: yield* Ref.make(settings),
    scope,
    sendUpstream: (rawJson, eventType) =>
      Queue.offer(writeQueue, rawJson).pipe(Effect.andThen(io.emitRaw("out", eventType, rawJson))),
    closeUpstream: (code, reason) =>
      upstream.writer.write(new Socket.CloseEvent(code, reason)).pipe(Effect.ignore),
  }
})

const readUpstream = (io: SessionIo, bridge: ActiveBridge, upstream: UpstreamIo, hooks: UpstreamHooks) =>
  upstream.pull.pipe(
    Effect.flatMap((frames) =>
      Effect.forEach(frames, (frame) => handleOpenRouterFrame(io, bridge, frame), {
        concurrency: 1,
        discard: true,
      }),
    ),
    Effect.forever,
    Effect.catch((error) => {
      const [code, reason] = closeDetailsFrom(error)
      return hooks.onClosed(code, reason)
    }),
  )

export const startUpstreamSession = Effect.fn("realtime.startUpstreamSession")(function* (
  io: SessionIo,
  requestedSettings: SessionSettings,
  hooks: UpstreamHooks,
): Effect.fn.Return<void, never, OpenRouterConfig | Keyring | Socket.WebSocketConstructor> {
  const timestamp = yield* nowIso
  const apiKey = yield* resolveApiKey.pipe(Effect.result)
  if (Result.isFailure(apiKey)) {
    yield* io.sendToClient({
      type: "error",
      error: fatalError("missing_api_key", apiKey.failure.message, false, timestamp),
    })
    return
  }

  const settings = sanitizeSettings(requestedSettings, capabilitiesFor(requestedSettings.model))
  const scope = yield* Scope.make()
  const upstream = yield* openSocketIo(apiKey.success, settings.model, scope).pipe(Effect.result)
  if (Result.isFailure(upstream)) {
    yield* Scope.close(scope, Exit.void)
    const message = `Could not connect to OpenRouter realtime endpoint: ${upstream.failure.message}`
    yield* io.sendToClient({ type: "error", error: fatalError("connect_failed", message, true, timestamp) })
    return
  }

  const bridge = yield* makeBridge(io, upstream.success, settings, scope)
  yield* hooks.register(bridge)
  yield* io.store.createSession({
    id: bridge.sessionId,
    settings,
    startedAt: timestamp,
    usage: initialRuntimeState().usage,
  })
  yield* io.sendToClient({
    type: "session.started",
    sessionId: bridge.sessionId,
    model: settings.model,
    settings,
    startedAt: timestamp,
  })
  yield* bridge.sendUpstream(encodeSessionUpdate(settings, bridge.capabilities, DEMO_TOOLS), "session.update")
  yield* Effect.forkIn(readUpstream(io, bridge, upstream.success, hooks), scope)
})
