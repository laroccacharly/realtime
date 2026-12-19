import { Array, Effect, Exit, Number, Option, Ref, Scope } from "effect"
import { SecureRandom } from "effect/crypto"
import { Socket } from "effect/socket"

import { type ClientMessage, decodeClientMessage, type PlaybackReport, encodeServerMessage, type ServerMessage } from "#shared"
import { SessionStore } from "../db/index.ts"
import { type ActiveBridge, nowIso, type SessionIo } from "./bridge.ts"
import { handleBridgeMessage } from "./client-messages.ts"
import { UNLOGGED_RAW_EVENT_TYPES } from "../constants.ts"
import { formatRawPayload } from "./codec.ts"
import type { Keyring, OpenRouterConfig } from "./credentials.ts"
import { initialSessionTelemetry, snapshotForReport } from "./telemetry.ts"
import { acquireEncoder, opusSender } from "../adapters/opus.ts"
import { startUpstreamSession } from "./upstream.ts"

const makeSessionIo = Effect.fn("realtime.makeSessionIo")(function* (
  clientSocket: Socket.Socket,
): Effect.fn.Return<SessionIo, never, SessionStore | SecureRandom.SecureRandom | Scope.Scope> {
  const store = yield* SessionStore
  const random = yield* SecureRandom.SecureRandom
  const writer = yield* clientSocket.writer
  const rawCounterRef = yield* Ref.make(0)
  const sendToClient = (message: ServerMessage) => writer.write(encodeServerMessage(message)).pipe(Effect.ignore)
  const emitRaw = Effect.fnUntraced(function* (direction: "in" | "out", eventType: string, rawJson: string) {
    if (UNLOGGED_RAW_EVENT_TYPES.has(eventType)) return
    const seq = yield* Ref.updateAndGet(rawCounterRef, Number.increment)
    const timestamp = yield* nowIso
    yield* sendToClient({
      type: "raw.event",
      event: { id: `${direction}-${seq}`, direction, eventType, timestamp, payload: formatRawPayload(rawJson) },
    })
  })
  return { store, sendToClient, emitRaw, makeUuid: random.uuidV4() }
})

// Lands in the service journal, next to the session it belongs to.
const logPlaybackReport = Effect.fn("realtime.logPlaybackReport")(function* (
  activeBridgeRef: Ref.Ref<Option.Option<ActiveBridge>>,
  report: PlaybackReport,
): Effect.fn.Return<void> {
  const bridge = yield* Ref.get(activeBridgeRef)
  const sessionId = Option.match(bridge, { onNone: () => "none", onSome: (active) => active.sessionId })
  const model = Option.match(bridge, { onNone: () => "none", onSome: (active) => active.model })
  const telemetry = yield* Option.match(bridge, {
    onNone: () => Effect.succeed(initialSessionTelemetry()),
    onSome: (active) => Ref.get(active.telemetryRef),
  })
  const server = snapshotForReport(telemetry, report.receivedSec)
  yield* Effect.logInfo("playback.report").pipe(
    Effect.annotateLogs({
      sessionId,
      model,
      ...report,
      ...server,
      contextStates: Array.join(report.contextStates, " "),
    }),
  )
})

// Serves one browser or CLI connection: each `session.start` opens a new OpenRouter session.
export const runClientSession = Effect.fn("realtime.runClientSession")(function* (
  clientSocket: Socket.Socket,
  activeCountRef: Ref.Ref<number>,
): Effect.fn.Return<
  void,
  Socket.SocketError,
  OpenRouterConfig | Keyring | SessionStore | Socket.WebSocketConstructor | SecureRandom.SecureRandom | Scope.Scope
> {
  const io = yield* makeSessionIo(clientSocket)
  const encoder = yield* Effect.cached(acquireEncoder)
  const clientPull = yield* Socket.readerString(clientSocket)
  const activeBridgeRef = yield* Ref.make<Option.Option<ActiveBridge>>(Option.none())

  const closeActiveBridge = Effect.fn("realtime.closeActiveBridge")(
    function* (code: number, reason: string): Effect.fn.Return<void> {
      const maybeBridge = yield* Ref.getAndSet(activeBridgeRef, Option.none())
      if (Option.isNone(maybeBridge)) return
      const bridge = maybeBridge.value
      yield* Ref.update(activeCountRef, (n) => Number.max(0, n - 1))
      const { transcripts, usage } = yield* Ref.get(bridge.stateRef)
      for (const entry of transcripts.values()) {
        if (entry.item.status === "streaming") {
          yield* io.store.upsertTranscript(bridge.sessionId, entry.seq, entry.item)
        }
      }
      const endedAt = yield* nowIso
      yield* io.store.finishSession({ id: bridge.sessionId, endedAt, closeCode: code, closeReason: reason, usage })
      yield* io.sendToClient({ type: "session.closed", sessionId: bridge.sessionId, code, reason, usage })
      yield* bridge.closeUpstream(code, reason)
      yield* Scope.close(bridge.scope, Exit.void)
    },
    Effect.uninterruptible,
  )

  const hooks = {
    register: (bridge: ActiveBridge) =>
      Ref.set(activeBridgeRef, Option.some(bridge)).pipe(Effect.andThen(Ref.update(activeCountRef, Number.increment))),
    onClosed: closeActiveBridge,
  }

  const handleClientMessage = Effect.fn("realtime.handleClientMessage")(function* (message: ClientMessage) {
    if (message.type === "session.start") {
      yield* closeActiveBridge(1000, "restarted")
      let sendToClient = io.sendToClient
      if (message.playbackCodec === "opus") {
        const codec = yield* encoder
        sendToClient = Option.match(codec, {
          onNone: () => io.sendToClient,
          onSome: (handle) => opusSender(handle, io.sendToClient),
        })
      }
      yield* startUpstreamSession({ ...io, sendToClient }, message.settings, hooks)
      return
    }
    if (message.type === "session.stop") {
      yield* closeActiveBridge(1000, "client_closed")
      return
    }
    if (message.type === "playback.report") {
      yield* logPlaybackReport(activeBridgeRef, message.report)
      return
    }
    const bridge = yield* Ref.get(activeBridgeRef)
    if (Option.isNone(bridge)) return
    yield* handleBridgeMessage(io, bridge.value, message)
  })

  // Frames that fail to decode are dropped; the typed client never sends them.
  const handleClientFrame = (frame: string) =>
    decodeClientMessage(frame).pipe(Effect.option, Effect.flatMap(Option.match({
      onNone: () => Effect.void,
      onSome: handleClientMessage,
    })))

  yield* clientPull.pipe(
    Effect.flatMap((frames) => Effect.forEach(frames, handleClientFrame, { concurrency: 1, discard: true })),
    Effect.forever,
    Effect.ignore,
    Effect.ensuring(closeActiveBridge(1000, "client_disconnected")),
  )
}, Effect.scoped)
