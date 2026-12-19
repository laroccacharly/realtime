import { Effect, Match, Option, Ref, String } from "effect"

import type { ClientMessage, SessionErrorRecord } from "#shared"
import { DEMO_TOOLS } from "../tools/index.ts"
import { type ActiveBridge, nowIso, type SessionIo } from "./bridge.ts"
import { encodeSessionUpdate, sanitizeSettings } from "./capabilities.ts"
import {
  encodeAudioAppend,
  encodeAudioClear,
  encodeAudioCommit,
  encodeItemTruncate,
  encodeResponseCancel,
  encodeResponseCreate,
  encodeUserImageItem,
  encodeUserTextItem,
} from "./codec.ts"
import { recordClientAppend } from "./telemetry.ts"
import { upsertAndSendTranscript } from "./transcript.ts"

const imageLabelFor = (text?: string): string => {
  if (text !== undefined && String.trim(text) !== "") {
    return String.trim(text)
  }
  return "[Image attached]"
}

export const handleBridgeMessage = Effect.fn("realtime.handleBridgeMessage")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  message: Exclude<ClientMessage, { readonly type: "session.start" | "session.stop" }>,
): Effect.fn.Return<void> {
  yield* Match.value(message).pipe(
    Match.when({ type: "session.update" }, (msg) =>
      Effect.gen(function* () {
        if (bridge.capabilities.configureOnce) {
          const timestamp = yield* nowIso
          const error: SessionErrorRecord = {
            code: Option.some("session_already_configured"),
            message: `${bridge.model} only accepts settings at session start; reconnect to change settings`,
            param: Option.none(),
            fatal: false,
            retryable: Option.some(false),
            createdAt: timestamp,
          }
          yield* io.store.recordError(bridge.sessionId, error)
          yield* io.sendToClient({ type: "error", error })
          return
        }
        const clean = sanitizeSettings(
          { ...msg.settings, model: bridge.model },
          bridge.capabilities,
        )
        yield* Ref.set(bridge.settingsRef, clean)
        yield* io.store.updateSettings(bridge.sessionId, clean)
        yield* bridge.sendUpstream(
          encodeSessionUpdate(clean, bridge.capabilities, DEMO_TOOLS),
          "session.update",
        )
        yield* io.sendToClient({ type: "session.updated", settings: clean })
      }),
    ),
    Match.when({ type: "audio.append" }, (msg) =>
      Ref.update(bridge.telemetryRef, recordClientAppend).pipe(
        Effect.andThen(
          bridge.sendUpstream(encodeAudioAppend(msg.audio), "input_audio_buffer.append"),
        ),
      ),
    ),
    Match.when({ type: "audio.commit" }, () =>
      Effect.gen(function* () {
        yield* bridge.sendUpstream(encodeAudioCommit(), "input_audio_buffer.commit")
        if (!bridge.capabilities.commitStartsResponse) {
          yield* bridge.sendUpstream(encodeResponseCreate(), "response.create")
        }
      }),
    ),
    Match.when({ type: "audio.clear" }, () =>
      bridge.sendUpstream(encodeAudioClear(), "input_audio_buffer.clear"),
    ),
    Match.when({ type: "text.send" }, (msg) =>
      Effect.gen(function* () {
        const text = String.trim(msg.text)
        if (text === "") return
        const timestamp = yield* nowIso
        const itemId = `user-${yield* io.makeUuid}`
        yield* upsertAndSendTranscript(io, bridge, {
          id: itemId,
          role: "user",
          fullText: text,
          status: "done",
          timestamp,
        })
        yield* bridge.sendUpstream(encodeUserTextItem(text), "conversation.item.create")
        yield* bridge.sendUpstream(encodeResponseCreate(), "response.create")
      }),
    ),
    Match.when({ type: "image.send" }, (msg) =>
      Effect.gen(function* () {
        const timestamp = yield* nowIso
        const itemId = `user-${yield* io.makeUuid}`
        yield* upsertAndSendTranscript(io, bridge, {
          id: itemId,
          role: "user",
          fullText: imageLabelFor(msg.text),
          status: "done",
          imageAttached: true,
          timestamp,
        })
        yield* bridge.sendUpstream(
          encodeUserImageItem(msg.dataUrl, msg.text),
          "conversation.item.create",
        )
        yield* bridge.sendUpstream(encodeResponseCreate(), "response.create")
      }),
    ),
    Match.when({ type: "response.create" }, () =>
      bridge.sendUpstream(encodeResponseCreate(), "response.create"),
    ),
    Match.when({ type: "response.cancel" }, () => {
      if (!bridge.capabilities.supportsCancel) return Effect.void
      return bridge.sendUpstream(encodeResponseCancel(), "response.cancel")
    }),
    // The session loop logs reports before they reach the bridge.
    Match.when({ type: "playback.report" }, () => Effect.void),
    Match.when({ type: "playback.truncate" }, (msg) => {
      if (!bridge.capabilities.supportsTruncate) return Effect.void
      return bridge.sendUpstream(
        encodeItemTruncate(msg.itemId, msg.audioEndMs),
        "conversation.item.truncate",
      )
    }),
    Match.exhaustive,
  )
})
