import { DateTime, Effect, type Ref, type Scope } from "effect"

import type { ModelCapabilities, ServerMessage, SessionSettings } from "#shared"
import type { SessionStore } from "../db/index.ts"
import type { SessionRuntimeState } from "./session-state.ts"
import type { SessionTelemetry } from "./telemetry.ts"

// What every session handler needs from the browser or CLI connection it serves.
export interface SessionIo {
  readonly store: SessionStore["Service"]
  readonly sendToClient: (message: ServerMessage) => Effect.Effect<void>
  readonly emitRaw: (direction: "in" | "out", eventType: string, rawJson: string) => Effect.Effect<void>
  readonly makeUuid: Effect.Effect<string>
}

// One live OpenRouter session, from connect to close.
export interface ActiveBridge {
  readonly sessionId: string
  readonly model: string
  readonly capabilities: ModelCapabilities
  readonly stateRef: Ref.Ref<SessionRuntimeState>
  readonly telemetryRef: Ref.Ref<SessionTelemetry>
  readonly sendUpstream: (rawJson: string, eventType: string) => Effect.Effect<void>
  readonly closeUpstream: (code: number, reason: string) => Effect.Effect<void>
  readonly scope: Scope.Closeable
  readonly settingsRef: Ref.Ref<SessionSettings>
}

export const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso))
