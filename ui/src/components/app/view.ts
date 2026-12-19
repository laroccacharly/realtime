import { Array, Number, Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Tabs } from "effect/ui/kit"

import { DEFAULT_VOICE, type ModelCapabilities, type RealtimeModel, type SessionSummary } from "#shared"
import { ConversationStage } from "#views/conversation-stage"
import { HistoryPanel } from "#views/history-panel"
import { RawEventDrawer } from "#views/raw-drawer"
import { SettingsPanel } from "#views/settings-panel"
import { ToastOverlay, ToastProvider } from "#views/toasts"
import { AppDef } from "./definition.ts"
import { AppMessage } from "./messages.ts"
import type { AppModel, AppTab } from "./model.ts"

const FALLBACK_CAPABILITIES: ModelCapabilities = {
  outputModalities: ["audio", "text"],
  turnDetectionModes: ["server_vad", "semantic_vad", "manual"],
  voices: [DEFAULT_VOICE, "alloy", "ash", "coral", "echo", "sage", "shimmer", "verse"],
  defaultVoice: DEFAULT_VOICE,
  supportsTools: true,
  autoContinueAfterTool: false,
  supportsCancel: true,
  supportsTruncate: true,
  supportsTemperature: true,
  supportsTextInput: true,
  supportsImageInput: true,
  supportsInputTranscription: false,
  hasOutputTranscript: true,
  configureOnce: false,
  commitStartsResponse: false,
}

const ServerPill = AppDef.fragment((h) =>
  AsyncResult.match(h.queries.health, {
    onInitial: () => h.span.class("pill").children(h.span.class("pill-dot"), "Connecting…"),
    onFailure: () => h.span.class("pill danger").children(h.span.class("pill-dot"), "Offline"),
    onSuccess: ({ value }) => {
      if (value.hasApiKey) {
        return h.span.class("pill ok").children(h.span.class("pill-dot"), "Ready")
      }
      return h.span
        .class("pill danger")
        .children(h.span.class("pill-dot"), "Missing API key — run `realtime login`")
    },
  }),
)

const parseTab = (value: string): AppTab => {
  if (value === "history") return "history"
  return "live"
}

const elapsedSecondsOf = (model: AppModel): number => {
  if (!model.connected) return 0
  return Option.match(model.startedAtMs, {
    onNone: () => 0,
    onSome: (started) => Number.max(0, Math.floor((model.nowMs - started) / 1000)),
  })
}

const successOrEmpty = <A, E>(result: AsyncResult.AsyncResult<ReadonlyArray<A>, E>): ReadonlyArray<A> => {
  if (AsyncResult.isSuccess(result)) return result.value
  return []
}

const failureMessageOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): Option.Option<string> => {
  if (AsyncResult.isFailure(result)) {
    const message = globalThis.String(result.cause)
    return Option.some(message)
  }
  return Option.none()
}

const detailOf = <A, E>(result: AsyncResult.AsyncResult<Option.Option<A>, E>): Option.Option<A> => {
  if (AsyncResult.isSuccess(result)) return result.value
  return Option.none()
}

export const appView = AppDef.view((h, model: AppModel) => {
  const models: ReadonlyArray<RealtimeModel> = successOrEmpty(h.queries.models)
  const modelsLoading = AsyncResult.isInitial(h.queries.models)
  const modelsError = failureMessageOf(h.queries.models)

  const capabilities = Option.match(
    Array.findFirst(models, (item) => item.id === model.settings.model),
    {
      onNone: () => FALLBACK_CAPABILITIES,
      onSome: (found) => found.capabilities,
    },
  )

  const elapsedSeconds = elapsedSecondsOf(model)
  const sessions: ReadonlyArray<SessionSummary> = successOrEmpty(h.queries.sessions)
  const sessionsLoading = AsyncResult.isInitial(h.queries.sessions)
  const detail = detailOf(h.queries.sessionDetail)
  const detailLoading =
    AsyncResult.isInitial(h.queries.sessionDetail) && Option.isSome(model.selectedHistoryId)

  return ToastProvider(h, {
    key: "realtime-toasts",
    view: (toastProvider) =>
      h.div.class("app-shell").children(
        Tabs(h, {
          key: "main-tabs",
          props: {
            value: model.tab,
            tabs: [{ value: "live" }, { value: "history" }],
          },
          onEmit: {
            Selected: ({ value }) => AppMessage.SelectedTab({ tab: parseTab(value) }),
          },
          view: (tabs) =>
            tabs.root(h.div.class("tabs-root")).children(
              h.header.class("topbar").children(
                h.div.class("brand").children(
                  h.span.class("brand-bars").children(h.span(), h.span(), h.span(), h.span()),
                  "realtime",
                ),
                tabs.list(h.div.class("tabs-list")).children(
                  tabs
                    .tab({ element: h.button.class("tab-btn"), value: "live" })
                    .attr("data-testid", "tab-live")
                    .children("Live"),
                  tabs
                    .tab({ element: h.button.class("tab-btn"), value: "history" })
                    .attr("data-testid", "tab-history")
                    .children(`History (${sessions.length})`),
                ),
                h.div.class("topbar-right").children(
                  ServerPill(h),
                  RawEventDrawer(h, {
                    open: model.rawDrawerOpen,
                    events: model.rawEvents,
                    filter: model.rawFilter,
                    onOpen: () => AppMessage.OpenedRawDrawer(),
                    onClose: () => AppMessage.ClosedRawDrawer(),
                    onFilterChange: (value) => AppMessage.ChangedRawFilter({ value }),
                    onClear: () => AppMessage.ClearedRawEvents(),
                  }),
                ),
              ),
              tabs.panel({ element: h.div.class("tab-panel"), value: "live" })?.children(
                h.div.class("studio-layout").children(
                  SettingsPanel(h, {
                    models,
                    modelsLoading,
                    modelsError,
                    settings: model.settings,
                    capabilities,
                    connected: model.connected,
                    connecting: model.connecting,
                    settingsOpen: model.settingsOpen,
                    onToggleSettings: () => AppMessage.ToggledSettings(),
                    openSelect: model.openSelect,
                    onOpenSelect: (id) => AppMessage.OpenedSelect({ id }),
                    onCloseSelect: () => AppMessage.ClosedSelect(),
                    onPickModel: (m) => AppMessage.PickedModel({ model: m }),
                    onPickVoice: (voice) => AppMessage.PickedVoice({ voice }),
                    onPickOutputModality: (modality) =>
                      AppMessage.PickedOutputModality({ modality }),
                    onPickTurnDetection: (mode) => AppMessage.PickedTurnDetection({ mode }),
                    onChangeTemperature: (value) => AppMessage.ChangedTemperature({ value }),
                    onToggleTools: (enabled) => AppMessage.ToggledTools({ enabled }),
                    onChangeInstructions: (value) => AppMessage.ChangedInstructions({ value }),
                    onConnect: () => AppMessage.ClickedStartSession(),
                    onDisconnect: () => AppMessage.ClickedStopSession(),
                    onApplySettings: () => AppMessage.ClickedApplySettings(),
                  }),
                  ConversationStage(h, {
                    connected: model.connected,
                    connecting: model.connecting,
                    micActive: model.micActive,
                    micLevel: model.micLevel,
                    userSpeaking: model.userSpeaking,
                    elapsedSeconds,
                    settings: model.settings,
                    capabilities,
                    usage: model.usage,
                    transcripts: model.transcripts,
                    toolCalls: model.toolCalls,
                    errors: model.errors,
                    draftText: model.draftText,
                    onUpdateDraft: (value) => AppMessage.UpdatedDraftText({ value }),
                    onSendText: () => AppMessage.SubmittedText(),
                    onPickImage: (file) => AppMessage.PickedImageFile({ file }),
                    onRejectedImage: (reason) => AppMessage.RejectedImageFile({ reason }),
                    onToggleMic: () => AppMessage.ClickedToggleMic(),
                    onCommitAudio: () => AppMessage.ClickedCommitAudio(),
                    onClearAudio: () => AppMessage.ClickedClearAudio(),
                    onCancelResponse: () => AppMessage.ClickedCancelResponse(),
                  }),
                ),
              ),
              tabs.panel({ element: h.div.class("tab-panel"), value: "history" })?.children(
                HistoryPanel(h, {
                  sessions,
                  loading: sessionsLoading,
                  selectedId: model.selectedHistoryId,
                  detail,
                  detailLoading,
                  onSelect: (id) => AppMessage.SelectedHistorySession({ id }),
                }),
              ),
            ),
        }),
        ToastOverlay(h, toastProvider),
      ),
  })
})
