import { Effect, Ref } from "effect"

import type { ActiveBridge, SessionIo } from "./bridge.ts"
import { upsertTranscriptDelta } from "./session-state.ts"

export const upsertAndSendTranscript = Effect.fn("realtime.upsertAndSendTranscript")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  input: {
    readonly id: string
    readonly role: "user" | "assistant"
    readonly delta?: string
    readonly fullText?: string
    readonly status: "streaming" | "done" | "interrupted"
    readonly imageAttached?: boolean
    readonly timestamp: string
  },
): Effect.fn.Return<void> {
  const result = yield* Ref.modify(bridge.stateRef, (state) => {
    const existed = state.transcripts.has(input.id)
    const next = upsertTranscriptDelta(state, input)
    return [
      { entry: next.entry, shouldPersist: !existed || input.status !== "streaming" },
      next.state,
    ] as const
  })
  // Skip per-delta SQLite writes while audio streams; final and closed items are persisted.
  if (result.shouldPersist) {
    yield* io.store.upsertTranscript(bridge.sessionId, result.entry.seq, result.entry.item)
  }
  yield* io.sendToClient({ type: "transcript.item", item: result.entry.item })
})
