import { Clock, Context, Effect, Exit, Layer, Option, PubSub, Ref, Scope, Stream, String } from "effect"

import {
  type ClientMessage,
  RealtimeClient,
  type RealtimeSessionHandle,
  type ServerMessage,
  type SessionSettings,
} from "#shared"
import { BrowserAudio } from "../adapters/browser-audio.ts"
import { PLAYBACK_REPORT_INTERVAL } from "../constants.ts"

export type BridgeEvent =
  | { readonly _tag: "Server"; readonly message: ServerMessage }
  | { readonly _tag: "MicChanged"; readonly active: boolean }
  | { readonly _tag: "MicLevel"; readonly level: number }
  | { readonly _tag: "BridgeError"; readonly message: string }
  | { readonly _tag: "Disconnected" }

export interface SessionBridgeShape {
  readonly events: Stream.Stream<BridgeEvent>
  readonly startSession: (settings: SessionSettings) => Effect.Effect<void>
  readonly updateSession: (settings: SessionSettings) => Effect.Effect<void>
  readonly stopSession: Effect.Effect<void>
  readonly sendText: (text: string) => Effect.Effect<void>
  readonly sendImage: (dataUrl: string, text?: string) => Effect.Effect<void>
  readonly commitAudio: Effect.Effect<void>
  readonly clearAudio: Effect.Effect<void>
  readonly cancelResponse: Effect.Effect<void>
  readonly toggleMic: (enable: boolean) => Effect.Effect<void>
}

interface ActiveConnection {
  readonly scope: Scope.Closeable
  readonly handle: RealtimeSessionHandle
}

const playbackRequest = (start: Extract<ClientMessage, { type: "session.start" }>, opus: boolean): ClientMessage => {
  if (opus) return { ...start, playbackCodec: "opus" }
  return start
}

const buildImageMessage = (dataUrl: string, text?: string): ClientMessage => {
  if (text !== undefined && String.trim(text) !== "") {
    return { type: "image.send", dataUrl, text }
  }
  return { type: "image.send", dataUrl }
}

export class SessionBridge extends Context.Service<SessionBridge, SessionBridgeShape>()(
  "realtime/ui/src/services/session-bridge/SessionBridge",
) {
  static readonly layer: Layer.Layer<SessionBridge, never, RealtimeClient | BrowserAudio> =
    Layer.effect(
      SessionBridge,
      Effect.gen(function* () {
        const client = yield* RealtimeClient
        const audio = yield* BrowserAudio
        const bus = yield* PubSub.unbounded<BridgeEvent>()
        const activeRef = yield* Ref.make<Option.Option<ActiveConnection>>(Option.none())
        const micScopeRef = yield* Ref.make<Option.Option<Scope.Closeable>>(Option.none())

        const publish = (event: BridgeEvent) => PubSub.publish(bus, event).pipe(Effect.asVoid)

        const stopMicInternal = Effect.gen(function* () {
          const current = yield* Ref.getAndSet(micScopeRef, Option.none())
          if (Option.isSome(current)) {
            yield* Scope.close(current.value, Exit.void)
          }
          yield* publish({ _tag: "MicChanged", active: false })
          yield* publish({ _tag: "MicLevel", level: 0 })
        })

        const closeActive = Effect.gen(function* () {
          yield* stopMicInternal
          yield* audio.stopPlayback
          const active = yield* Ref.getAndSet(activeRef, Option.none())
          if (Option.isNone(active)) return
          yield* active.value.handle.send({ type: "session.stop" }).pipe(Effect.ignore)
          yield* active.value.handle.close
          yield* Scope.close(active.value.scope, Exit.void)
        })

        const sendToActive = Effect.fn("SessionBridge.sendToActive")(function* (
          message: ClientMessage,
        ): Effect.fn.Return<void> {
          const active = yield* Ref.get(activeRef)
          if (Option.isNone(active)) return
          yield* active.value.handle
            .send(message)
            .pipe(Effect.catch((error) => publish({ _tag: "BridgeError", message: error.message })))
        })

        const sendReport = (handle: RealtimeSessionHandle, reason: string) =>
          audio.report(reason).pipe(
            Effect.flatMap((report) => handle.send({ type: "playback.report", report })),
            Effect.ignore,
          )

        // Reports while audio arrives or plays, so a reply that goes quiet shows in the server log.
        const reportIfChanged = Effect.fn("SessionBridge.reportIfChanged")(function* (
          handle: RealtimeSessionHandle,
          lastRef: Ref.Ref<string>,
        ): Effect.fn.Return<void> {
          yield* Effect.sleep(PLAYBACK_REPORT_INTERVAL)
          const report = yield* audio.report("periodic")
          const fingerprint = `${report.receivedSec}/${report.playedSec}/${report.stops}/${report.underruns}/${report.contextState}`
          const last = yield* Ref.getAndSet(lastRef, fingerprint)
          if (fingerprint === last && report.queuedSec === 0) return
          yield* handle.send({ type: "playback.report", report }).pipe(Effect.ignore)
        })

        const reportPeriodically = Effect.fn("SessionBridge.reportPeriodically")(function* (
          handle: RealtimeSessionHandle,
        ): Effect.fn.Return<never> {
          const lastRef = yield* Ref.make("")
          return yield* reportIfChanged(handle, lastRef).pipe(Effect.forever)
        })

        const truncateInterruptedReply = Effect.fn("SessionBridge.truncateInterruptedReply")(
          function* (handle: RealtimeSessionHandle): Effect.fn.Return<void> {
            yield* sendReport(handle, "speech.started")
            const position = yield* audio.stopPlayback
            if (Option.isNone(position)) return
            yield* handle
              .send({
                type: "playback.truncate",
                itemId: position.value.itemId,
                audioEndMs: position.value.audioEndMs,
              })
              .pipe(Effect.ignore)
          },
        )

        // Audio goes to the player only: the view ignores it, so publishing it would only cost renders.
        const handleServerMessage = Effect.fnUntraced(function* (
          handle: RealtimeSessionHandle,
          message: ServerMessage,
        ): Effect.fn.Return<void> {
          if (message.type === "audio.delta") {
            yield* audio.enqueueAudio(message)
            return
          }
          if (message.type === "audio.done") return
          if (message.type === "speech.started") yield* truncateInterruptedReply(handle)
          if (message.type === "session.closed") yield* audio.stopPlayback
          yield* publish({ _tag: "Server", message })
        })

        const startSession = Effect.fn("SessionBridge.startSession")(function* (
          settings: SessionSettings,
        ): Effect.fn.Return<void> {
          yield* closeActive
          yield* audio.resetStats
          yield* audio.warmUp
          const sessionScope = yield* Scope.make()
          const opened = yield* client.openSession.pipe(
            Scope.provide(sessionScope),
            Effect.match({
              onFailure: (error) => ({ ok: false as const, message: error.message }),
              onSuccess: (handle) => ({ ok: true as const, handle }),
            }),
          )

          if (!opened.ok) {
            yield* Scope.close(sessionScope, Exit.void)
            yield* publish({ _tag: "BridgeError", message: opened.message })
            yield* publish({ _tag: "Disconnected" })
            return
          }

          const connection: ActiveConnection = { scope: sessionScope, handle: opened.handle }
          yield* Ref.set(activeRef, Option.some(connection))

          yield* opened.handle.events.pipe(
            Stream.runForEach((message) => handleServerMessage(opened.handle, message)),
            Effect.catch((error) => publish({ _tag: "BridgeError", message: error.message })),
            Effect.ensuring(
              Effect.gen(function* () {
                const current = yield* Ref.get(activeRef)
                if (Option.isSome(current) && current.value.scope === sessionScope) {
                  yield* Ref.set(activeRef, Option.none())
                  yield* stopMicInternal
                  yield* audio.stopPlayback
                  yield* publish({ _tag: "Disconnected" })
                }
              }),
            ),
            Effect.forkIn(sessionScope),
          )

          yield* reportPeriodically(opened.handle).pipe(Effect.forkIn(sessionScope))

          const start: ClientMessage = { type: "session.start", settings }
          yield* opened.handle
            .send(playbackRequest(start, audio.supportsOpus))
            .pipe(Effect.catch((error) => publish({ _tag: "BridgeError", message: error.message })))
        })

        const toggleMic = Effect.fn("SessionBridge.toggleMic")(function* (
          enable: boolean,
        ): Effect.fn.Return<void> {
          if (!enable) {
            yield* stopMicInternal
            return
          }
          const existing = yield* Ref.get(micScopeRef)
          if (Option.isSome(existing)) return

          const active = yield* Ref.get(activeRef)
          if (Option.isNone(active)) {
            yield* publish({
              _tag: "BridgeError",
              message: "Start a session before enabling the microphone",
            })
            return
          }

          const micScope = yield* Scope.make()
          yield* Ref.set(micScopeRef, Option.some(micScope))
          const lastLevelRef = yield* Ref.make(0)

          yield* publish({ _tag: "MicChanged", active: true })

          yield* audio.micChunks.pipe(
            Stream.runForEach(({ base64, level }) =>
              Effect.gen(function* () {
                yield* sendToActive({ type: "audio.append", audio: base64 })
                const now = yield* Clock.currentTimeMillis
                const previous = yield* Ref.get(lastLevelRef)
                if (now - previous >= 80) {
                  yield* Ref.set(lastLevelRef, now)
                  yield* publish({ _tag: "MicLevel", level })
                }
              }),
            ),
            Effect.catch((error) => publish({ _tag: "BridgeError", message: error.message })),
            Effect.ensuring(
              Effect.gen(function* () {
                const current = yield* Ref.get(micScopeRef)
                if (Option.isSome(current) && current.value === micScope) {
                  yield* Ref.set(micScopeRef, Option.none())
                  yield* publish({ _tag: "MicChanged", active: false })
                  yield* publish({ _tag: "MicLevel", level: 0 })
                }
              }),
            ),
            Effect.forkIn(micScope),
          )
        })

        const events: Stream.Stream<BridgeEvent> = Stream.fromPubSub(bus)

        return SessionBridge.of({
          events,
          startSession,
          updateSession: (settings) => sendToActive({ type: "session.update", settings }),
          stopSession: closeActive,
          sendText: (text) => sendToActive({ type: "text.send", text }),
          sendImage: (dataUrl, text) => sendToActive(buildImageMessage(dataUrl, text)),
          commitAudio: sendToActive({ type: "audio.commit" }),
          clearAudio: sendToActive({ type: "audio.clear" }),
          cancelResponse: audio.stopPlayback.pipe(
            Effect.andThen(sendToActive({ type: "response.cancel" })),
          ),
          toggleMic,
        })
      }),
    )
}
