import { Schema } from "effect"
import { UiSchema } from "effect/ui"

import { OutputModality, ServerMessage, TurnDetectionMode } from "#shared"
import { AppTab } from "./model.ts"

export const AppMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: AppTab },
  OpenedSelect: { id: Schema.String },
  ClosedSelect: {},
  PickedModel: { model: Schema.String },
  PickedVoice: { voice: Schema.String },
  PickedOutputModality: { modality: OutputModality },
  PickedTurnDetection: { mode: TurnDetectionMode },
  ChangedTemperature: { value: Schema.Finite },
  ToggledTools: { enabled: Schema.Boolean },
  ChangedInstructions: { value: Schema.String },
  ToggledSettings: {},
  ClickedStartSession: {},
  ClickedStopSession: {},
  ClickedApplySettings: {},
  UpdatedDraftText: { value: Schema.String },
  SubmittedText: {},
  PickedImageFile: { file: Schema.instanceOf(File) },
  RejectedImageFile: { reason: Schema.String },
  ClickedToggleMic: {},
  ClickedCommitAudio: {},
  ClickedClearAudio: {},
  ClickedCancelResponse: {},
  OpenedRawDrawer: {},
  ClosedRawDrawer: {},
  ChangedRawFilter: { value: Schema.String },
  ClearedRawEvents: {},
  SelectedHistorySession: { id: Schema.String },
  ReceivedServerMessage: { message: ServerMessage },
  MicStateChanged: { active: Schema.Boolean },
  MicLevelUpdated: { level: Schema.Finite },
  BridgeErrored: { message: Schema.String },
  BridgeDisconnected: {},
  ClockTicked: { nowMs: Schema.Finite },
})
export type AppMessage = typeof AppMessage.Type
