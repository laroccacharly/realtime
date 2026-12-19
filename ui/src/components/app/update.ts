import { Array, DateTime, Match, Number, Option, String } from "effect"
import { AsyncResult } from "effect/reactivity"

import {
  emptyUsage,
  type ModelCapabilities,
  type RawEventEntry,
  type SessionErrorRecord,
  type SessionSettings,
  type ToolCallRecord,
  type TranscriptItem,
} from "#shared"
import { MAX_RAW_EVENTS } from "../../constants.ts"
import {
  CancelResponse,
  ClearAudio,
  CommitAudio,
  PostToast,
  RefreshSessions,
  SendImageFile,
  SendText,
  StartSession,
  StopSession,
  ToggleMic,
  UpdateSession,
} from "./commands.ts"
import { AppDef } from "./definition.ts"

const upsertTranscript = (
  items: ReadonlyArray<TranscriptItem>,
  incoming: TranscriptItem,
): ReadonlyArray<TranscriptItem> =>
  Option.match(Array.findFirstIndex(items, (item) => item.id === incoming.id), {
    onNone: () => [...items, incoming],
    onSome: (index) =>
      Array.map(items, (item, i) => {
        if (i === index) return incoming
        return item
      }),
  })

const upsertToolCall = (
  calls: ReadonlyArray<ToolCallRecord>,
  incoming: ToolCallRecord,
): ReadonlyArray<ToolCallRecord> =>
  Option.match(Array.findFirstIndex(calls, (call) => call.callId === incoming.callId), {
    onNone: () => [...calls, incoming],
    onSome: (index) =>
      Array.map(calls, (call, i) => {
        if (i === index) return incoming
        return call
      }),
  })

const appendRawEvent = (
  events: ReadonlyArray<RawEventEntry>,
  incoming: RawEventEntry,
): ReadonlyArray<RawEventEntry> => {
  const next = [...events, incoming]
  if (next.length > MAX_RAW_EVENTS) {
    return Array.drop(next, next.length - MAX_RAW_EVENTS)
  }
  return next
}

const pickAllowed = <A>(
  allowed: ReadonlyArray<A>,
  current: A,
  fallback: A,
): A => {
  if (Array.contains(allowed, current)) return current
  return allowed[0] ?? fallback
}

const reconcileSettingsForModel = (
  current: SessionSettings,
  modelId: string,
  capabilities: Option.Option<ModelCapabilities>,
): SessionSettings =>
  Option.match(capabilities, {
    onNone: () => ({ ...current, model: modelId }),
    onSome: (caps) => ({
      ...current,
      model: modelId,
      voice: pickAllowed(caps.voices, current.voice, caps.defaultVoice),
      outputModality: pickAllowed(caps.outputModalities, current.outputModality, "audio"),
      turnDetection: pickAllowed(caps.turnDetectionModes, current.turnDetection, "server_vad"),
      toolsEnabled: caps.supportsTools && current.toolsEnabled,
    }),
  })

const parseStartedAtMillis = (iso: string, fallback: number): number =>
  Option.match(DateTime.make(iso), {
    onNone: () => fallback,
    onSome: DateTime.toEpochMillis,
  })

const capabilitiesForModel = <E>(
  modelsResult: AsyncResult.AsyncResult<
    ReadonlyArray<{ readonly id: string; readonly capabilities: ModelCapabilities }>,
    E
  >,
  model: string,
): Option.Option<ModelCapabilities> => {
  if (!AsyncResult.isSuccess(modelsResult)) return Option.none()
  return Option.map(
    Array.findFirst(modelsResult.value, (item) => item.id === model),
    (found) => found.capabilities,
  )
}

const errorToastTitle = (error: SessionErrorRecord): string => {
  if (error.fatal) return "Session error"
  return "Model warning"
}

const connectingAfterError = (current: boolean, fatal: boolean): boolean => {
  if (fatal) return false
  return current
}

export const update = {
  SelectedTab: AppDef.update("SelectedTab", ($, { tab }) => {
    if (tab === "history") {
      return $.evolve({ tab }).run(RefreshSessions.make({}))
    }
    return $.evolve({ tab })
  }),
  OpenedSelect: AppDef.update("OpenedSelect", ($, { id }) =>
    $.evolve({ openSelect: Option.some(id) }),
  ),
  ClosedSelect: AppDef.update("ClosedSelect", ($) => $.evolve({ openSelect: Option.none() })),
  PickedModel: AppDef.update("PickedModel", ($, { model }) => {
    const known = capabilitiesForModel($.queries.models, model)
    return $.evolve({
      openSelect: Option.none(),
      settings: reconcileSettingsForModel($.model.settings, model, known),
    })
  }),
  PickedVoice: AppDef.update("PickedVoice", ($, { voice }) =>
    $.evolve({
      openSelect: Option.none(),
      settings: { ...$.model.settings, voice },
    }),
  ),
  PickedOutputModality: AppDef.update("PickedOutputModality", ($, { modality }) =>
    $.evolve({
      openSelect: Option.none(),
      settings: { ...$.model.settings, outputModality: modality },
    }),
  ),
  PickedTurnDetection: AppDef.update("PickedTurnDetection", ($, { mode }) =>
    $.evolve({
      openSelect: Option.none(),
      settings: { ...$.model.settings, turnDetection: mode },
    }),
  ),
  ChangedTemperature: AppDef.update("ChangedTemperature", ($, { value }) =>
    $.evolve({
      settings: { ...$.model.settings, temperature: Number.round(value, 2) },
    }),
  ),
  ToggledTools: AppDef.update("ToggledTools", ($, { enabled }) =>
    $.evolve({
      settings: { ...$.model.settings, toolsEnabled: enabled },
    }),
  ),
  ChangedInstructions: AppDef.update("ChangedInstructions", ($, { value }) =>
    $.evolve({
      settings: { ...$.model.settings, instructions: value },
    }),
  ),
  ToggledSettings: AppDef.update("ToggledSettings", ($) =>
    $.evolve({ settingsOpen: !$.model.settingsOpen }),
  ),
  ClickedStartSession: AppDef.update("ClickedStartSession", ($) =>
    $.evolve({
      connecting: true,
      settingsOpen: false,
      transcripts: [],
      toolCalls: [],
      errors: [],
      rawEvents: [],
      usage: emptyUsage(),
      userSpeaking: false,
    }).run(StartSession.make({ settings: $.model.settings })),
  ),
  ClickedStopSession: AppDef.update("ClickedStopSession", ($) =>
    $.evolve({
      connected: false,
      connecting: false,
      micActive: false,
      micLevel: 0,
      userSpeaking: false,
    }).run(StopSession.make({})),
  ),
  ClickedApplySettings: AppDef.update("ClickedApplySettings", ($) =>
    $.evolve({ settingsOpen: false }).run(UpdateSession.make({ settings: $.model.settings })),
  ),
  UpdatedDraftText: AppDef.update("UpdatedDraftText", ($, { value }) =>
    $.evolve({ draftText: value }),
  ),
  SubmittedText: AppDef.update("SubmittedText", ($) => {
    const text = String.trim($.model.draftText)
    if (!$.model.connected || text === "") return $.model
    return $.evolve({ draftText: "" }).run(SendText.make({ text }))
  }),
  PickedImageFile: AppDef.update("PickedImageFile", ($, { file }) => {
    if (!$.model.connected) return $.model
    const caption = String.trim($.model.draftText)
    return $.evolve({ draftText: "" }).run(SendImageFile.make({ file, caption }))
  }),
  RejectedImageFile: AppDef.update("RejectedImageFile", ($, { reason }) =>
    $.run(
      PostToast.make({
        id: "image-rejected",
        title: "Image rejected",
        description: reason,
        kind: "error",
      }),
    ),
  ),
  ClickedToggleMic: AppDef.update("ClickedToggleMic", ($) =>
    $.run(ToggleMic.make({ enable: !$.model.micActive })),
  ),
  ClickedCommitAudio: AppDef.update("ClickedCommitAudio", ($) => $.run(CommitAudio.make({}))),
  ClickedClearAudio: AppDef.update("ClickedClearAudio", ($) => $.run(ClearAudio.make({}))),
  ClickedCancelResponse: AppDef.update("ClickedCancelResponse", ($) =>
    $.run(CancelResponse.make({})),
  ),
  OpenedRawDrawer: AppDef.update("OpenedRawDrawer", ($) => $.evolve({ rawDrawerOpen: true })),
  ClosedRawDrawer: AppDef.update("ClosedRawDrawer", ($) => $.evolve({ rawDrawerOpen: false })),
  ChangedRawFilter: AppDef.update("ChangedRawFilter", ($, { value }) =>
    $.evolve({ rawFilter: value }),
  ),
  ClearedRawEvents: AppDef.update("ClearedRawEvents", ($) => $.evolve({ rawEvents: [] })),
  SelectedHistorySession: AppDef.update("SelectedHistorySession", ($, { id }) =>
    $.evolve({ selectedHistoryId: Option.some(id) }),
  ),
  MicStateChanged: AppDef.update("MicStateChanged", ($, { active }) =>
    $.evolve({ micActive: active }),
  ),
  MicLevelUpdated: AppDef.update("MicLevelUpdated", ($, { level }) =>
    $.evolve({ micLevel: level }),
  ),
  ClockTicked: AppDef.update("ClockTicked", ($, { nowMs }) => $.evolve({ nowMs })),
  BridgeDisconnected: AppDef.update("BridgeDisconnected", ($) =>
    $.evolve({
      connected: false,
      connecting: false,
      micActive: false,
      micLevel: 0,
      userSpeaking: false,
    }),
  ),
  BridgeErrored: AppDef.update("BridgeErrored", ($, { message }) =>
    $.evolve({ connecting: false }).run(
      PostToast.make({
        id: "bridge-error",
        title: "Connection error",
        description: message,
        kind: "error",
      }),
    ),
  ),
  ReceivedServerMessage: AppDef.update("ReceivedServerMessage", ($, { message }) =>
    Match.value(message).pipe(
      Match.when({ type: "session.started" }, (ev) => {
        const startedAtMs = parseStartedAtMillis(ev.startedAt, $.model.nowMs)
        return $.evolve({
          connected: true,
          connecting: false,
          sessionId: Option.some(ev.sessionId),
          settings: ev.settings,
          startedAtMs: Option.some(startedAtMs),
          nowMs: startedAtMs,
        }).run(RefreshSessions.make({}))
      }),
      Match.when({ type: "session.updated" }, (ev) =>
        $.evolve({ settings: ev.settings }).run(
          PostToast.make({
            id: "session-updated",
            title: "Settings applied",
            description: `Updated live session for ${ev.settings.model}`,
            kind: "info",
          }),
        ),
      ),
      Match.when({ type: "session.closed" }, (ev) =>
        $.evolve({
          connected: false,
          connecting: false,
          micActive: false,
          micLevel: 0,
          userSpeaking: false,
          usage: ev.usage,
        }).run(RefreshSessions.make({})),
      ),
      Match.when({ type: "transcript.item" }, (ev) =>
        $.evolve({ transcripts: upsertTranscript($.model.transcripts, ev.item) }),
      ),
      Match.when({ type: "tool.call" }, (ev) =>
        $.evolve({ toolCalls: upsertToolCall($.model.toolCalls, ev.call) }),
      ),
      Match.when({ type: "usage.updated" }, (ev) => $.evolve({ usage: ev.usage })),
      Match.when({ type: "speech.started" }, () => $.evolve({ userSpeaking: true })),
      Match.when({ type: "speech.stopped" }, () => $.evolve({ userSpeaking: false })),
      Match.when({ type: "error" }, (ev) =>
        $.evolve({
          errors: [...$.model.errors, ev.error],
          connecting: connectingAfterError($.model.connecting, ev.error.fatal),
        }).run(
          PostToast.make({
            id: `err-${Option.getOrElse(ev.error.code, () => "generic")}`,
            title: errorToastTitle(ev.error),
            description: ev.error.message,
            kind: "error",
          }),
        ),
      ),
      Match.when({ type: "raw.event" }, (ev) =>
        $.evolve({ rawEvents: appendRawEvent($.model.rawEvents, ev.event) }),
      ),
      Match.when({ type: "audio.delta" }, () => $.model),
      Match.when({ type: "audio.done" }, () => $.model),
      Match.exhaustive,
    ),
  ),
}
