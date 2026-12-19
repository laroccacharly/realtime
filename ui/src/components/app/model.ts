import { Option, Schema } from "effect"

import {
  DEFAULT_INSTRUCTIONS,
  DEFAULT_MODEL,
  DEFAULT_TEMPERATURE,
  DEFAULT_VOICE,
  RawEventEntry,
  SessionErrorRecord,
  SessionSettings,
  SessionUsage,
  ToolCallRecord,
  TranscriptItem,
  emptyUsage,
} from "#shared"

export const AppTab = Schema.Literals(["live", "history"])
export type AppTab = typeof AppTab.Type

export const AppModel = Schema.Struct({
  tab: AppTab,
  settings: SessionSettings,
  connected: Schema.Boolean,
  connecting: Schema.Boolean,
  sessionId: Schema.Option(Schema.String),
  startedAtMs: Schema.Option(Schema.Finite),
  nowMs: Schema.Finite,
  micActive: Schema.Boolean,
  micLevel: Schema.Finite,
  userSpeaking: Schema.Boolean,
  draftText: Schema.String,
  usage: SessionUsage,
  transcripts: Schema.Array(TranscriptItem),
  toolCalls: Schema.Array(ToolCallRecord),
  errors: Schema.Array(SessionErrorRecord),
  rawEvents: Schema.Array(RawEventEntry),
  settingsOpen: Schema.Boolean,
  rawDrawerOpen: Schema.Boolean,
  rawFilter: Schema.String,
  openSelect: Schema.Option(Schema.String),
  selectedHistoryId: Schema.Option(Schema.String),
})
export type AppModel = typeof AppModel.Type

export const initialModel = (): AppModel => ({
  tab: "live",
  settings: {
    model: DEFAULT_MODEL,
    instructions: DEFAULT_INSTRUCTIONS,
    voice: DEFAULT_VOICE,
    outputModality: "audio",
    turnDetection: "server_vad",
    temperature: DEFAULT_TEMPERATURE,
    toolsEnabled: true,
  },
  connected: false,
  connecting: false,
  sessionId: Option.none(),
  startedAtMs: Option.none(),
  nowMs: 0,
  micActive: false,
  micLevel: 0,
  userSpeaking: false,
  draftText: "",
  usage: emptyUsage(),
  transcripts: [],
  toolCalls: [],
  errors: [],
  rawEvents: [],
  settingsOpen: false,
  rawDrawerOpen: false,
  rawFilter: "",
  openSelect: Option.none(),
  selectedHistoryId: Option.none(),
})
