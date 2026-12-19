import { Array, ByteSize, Function, Option, String } from "effect"
import type { Html } from "effect/ui/html"
import { Button, FileDrop, Input, Meter } from "effect/ui/kit"

import {
  MAX_SESSION_DURATION_SECONDS,
  type ModelCapabilities,
  type SessionErrorRecord,
  type SessionSettings,
  type SessionUsage,
  type ToolCallRecord,
  type TranscriptItem,
  transcriptText,
} from "#shared"
import { MAX_IMAGE_BYTES } from "../constants.ts"
import { formatDuration, formatTimestamp, formatUsageSummary } from "./format.ts"
import { mergeTimeline } from "./timeline.ts"

export interface ConversationStageProps<M> {
  readonly connected: boolean
  readonly connecting: boolean
  readonly micActive: boolean
  readonly micLevel: number
  readonly userSpeaking: boolean
  readonly elapsedSeconds: number
  readonly settings: SessionSettings
  readonly capabilities: ModelCapabilities
  readonly usage: SessionUsage
  readonly transcripts: ReadonlyArray<TranscriptItem>
  readonly toolCalls: ReadonlyArray<ToolCallRecord>
  readonly errors: ReadonlyArray<SessionErrorRecord>
  readonly draftText: string
  readonly onUpdateDraft: (value: string) => M
  readonly onSendText: () => M
  readonly onPickImage: (file: File) => M
  readonly onRejectedImage: (reason: string) => M
  readonly onToggleMic: () => M
  readonly onCommitAudio: () => M
  readonly onClearAudio: () => M
  readonly onCancelResponse: () => M
}

const statusLabelOf = (connecting: boolean, connected: boolean, speaking: boolean): string => {
  if (connecting) return "Connecting"
  if (!connected) return "Idle"
  if (speaking) return "Speaking"
  return "Live"
}

const statusClassOf = (connected: boolean, speaking: boolean): string => {
  if (!connected) return "pill"
  if (speaking) return "pill live"
  return "pill ok"
}

const micClassOf = (active: boolean): string => {
  if (active) return "btn btn-mic-live"
  return "btn"
}

const micLabelOf = (active: boolean): string => {
  if (active) return "Mute mic"
  return "Start mic"
}

const inputPlaceholderOf = (supportsText: boolean): string => {
  if (supportsText) return "Type a message to send to the realtime model…"
  return "This model accepts audio input only"
}

const errorKindOf = (fatal: boolean): string => {
  if (fatal) return "Fatal error"
  return "Warning"
}

const errorPrefixOf = (error: SessionErrorRecord): string => {
  const kind = errorKindOf(error.fatal)
  return Option.match(error.code, {
    onNone: () => kind,
    onSome: (code) => `${kind} (${code})`,
  })
}

const emptySubtitle = (connected: boolean): string => {
  if (connected) return "Session is live. Enable your microphone or send a text message below."
  return "Pick a realtime model on the left and press Start session to begin."
}

const emptyStage = <M>(h: Html.H<M>, props: ConversationStageProps<M>) => {
  if (props.transcripts.length > 0 || props.toolCalls.length > 0 || props.errors.length > 0) {
    return false as const
  }
  return h.div.class("empty-stage").children(
    h.h2("OpenRouter Realtime Voice Studio"),
    h.p(emptySubtitle(props.connected)),
  )
}

const statusTag = <M>(h: Html.H<M>, status: TranscriptItem["status"]) => {
  if (status === "done") return false as const
  return h.span(status)
}

const imageTag = <M>(h: Html.H<M>, attached: boolean) => {
  if (!attached) return false as const
  return h.span("image")
}

const transcriptCard = <M>(h: Html.H<M>, item: TranscriptItem) =>
  h.article
    .key(item.id)
    .class(`msg-card ${item.role}`)
    .attr("data-testid", `transcript-${item.role}`)
    .children(
      h.div.class("msg-meta").children(
        h.span(item.role),
        h.span(formatTimestamp(item.createdAt)),
        statusTag(h, item.status),
        imageTag(h, item.imageAttached),
      ),
      h.div.class("msg-text").children(transcriptText(item)),
    )

const toolCard = <M>(h: Html.H<M>, call: ToolCallRecord) =>
  h.article
    .key(`tool-${call.callId}`)
    .class("tool-card")
    .attr("data-testid", "tool-call-card")
    .children(
      h.div.class("tool-header").children(h.span(`tool: ${call.name}`), h.span(`[${call.status}]`)),
      h.div.class("tool-body").children(`args: ${call.argumentsJson}`),
      Option.match(call.outputJson, {
        onNone: () => false as const,
        onSome: (output) => h.div.class("tool-body").children(`output: ${output}`),
      }),
    )

const manualButtons = <M>(h: Html.H<M>, props: ConversationStageProps<M>) => {
  if (!props.connected || props.settings.turnDetection !== "manual") {
    return false as const
  }
  return h.div.class("voice-row").children(
    Button(h, { onPress: props.onCommitAudio() })
      .class("btn btn-sm")
      .attr("data-testid", "commit-audio-btn")
      .children("Commit turn"),
    Button(h, { onPress: props.onClearAudio() }).class("btn btn-sm").children("Clear buffer"),
  )
}

const cancelButton = <M>(h: Html.H<M>, props: ConversationStageProps<M>) => {
  if (!props.connected || !props.capabilities.supportsCancel) return false as const
  return Button(h, { onPress: props.onCancelResponse() })
    .class("btn btn-sm")
    .attr("data-testid", "cancel-response-btn")
    .children("Interrupt")
}

const imageUploadControl = <M>(h: Html.H<M>, props: ConversationStageProps<M>) => {
  if (!props.capabilities.supportsImageInput) return false as const
  return FileDrop(h, {
    key: "image-upload",
    props: {
      accept: ["image/*"],
      multiple: false,
      maxSize: ByteSize.bytes(MAX_IMAGE_BYTES),
      disabled: !props.connected,
    },
    onEmit: {
      Picked: ({ files }) => {
        const first = files[0]
        if (first === undefined) return Function.constUndefined()
        return props.onPickImage(first)
      },
      Rejected: ({ reason }) => props.onRejectedImage(reason),
    },
    view: (fileDrop) =>
      fileDrop.root(h.div).children(
        fileDrop
          .trigger(h.button.class("btn"))
          .attr("data-testid", "image-upload-btn")
          .children("Image"),
      ),
  })
}

export const ConversationStage = <M>(h: Html.H<M>, props: ConversationStageProps<M>) => {
  const statusLabel = statusLabelOf(props.connecting, props.connected, props.userSpeaking)
  const statusClass = statusClassOf(props.connected, props.userSpeaking)
  const canSendText = props.connected && props.capabilities.supportsTextInput
  const levelPct = Math.round(props.micLevel * 100)

  return h.section.class("stage-pane").children(
    h.div.class("stage-bar").children(
      h.div.class("voice-row").children(
        h.span
          .class(statusClass)
          .attr("data-testid", "session-status")
          .children(h.span.class("pill-dot"), statusLabel),
        h.span.class("pill").children(props.settings.model),
      ),
      h.div.class("stage-metrics").children(
        h.span
          .attr("data-testid", "session-timer")
          .children(
            "Timer ",
            h.strong(
              `${formatDuration(props.elapsedSeconds)} / ${formatDuration(MAX_SESSION_DURATION_SECONDS)}`,
            ),
          ),
        h.span
          .attr("data-testid", "session-usage")
          .children("Usage ", h.strong(formatUsageSummary(props.usage))),
      ),
    ),
    h.div
      .class("transcript-scroll")
      .attr("data-testid", "transcript-list")
      .children(
        emptyStage(h, props),
        Array.map(mergeTimeline(props.transcripts, props.toolCalls), (entry) => {
          if (entry.kind === "tool") return toolCard(h, entry.call)
          return transcriptCard(h, entry.item)
        }),
        Array.map(props.errors, (error, index) =>
          h.div
            .key(`err-${index}-${error.createdAt}`)
            .class("error-banner")
            .attr("data-testid", "session-error")
            .children(`${errorPrefixOf(error)}: ${error.message}`),
        ),
      ),
    h.div.class("dock").children(
      h.div.class("voice-row").children(
        Button(h, {
          props: { disabled: !props.connected },
          onPress: props.onToggleMic(),
        })
          .class(micClassOf(props.micActive))
          .attr("data-testid", "mic-toggle-btn")
          .children(micLabelOf(props.micActive)),
        Meter(h, {
          key: "mic-level-meter",
          props: {
            value: levelPct,
            min: 0,
            max: 100,
            valueText: `${levelPct}% input level`,
          },
          view: (meter) =>
            meter.root(h.div.class("meter-root")).children(
              meter.label(h.span.class("meter-label")).children("Level"),
              meter.track(h.div.class("meter-track")).children(
                meter.indicator(h.div.class("meter-fill")),
              ),
            ),
        }),
        manualButtons(h, props),
        cancelButton(h, props),
      ),
      h.form
        .class("text-row")
        .on("submit", () => props.onSendText(), { preventDefault: true })
        .children(
          Input(h, {
            props: {
              value: props.draftText,
              disabled: !canSendText,
            },
            onUpdate: ({ value }) => props.onUpdateDraft(value),
          })
            .class("text-input")
            .attr("data-testid", "text-turn-input")
            .attr("placeholder", inputPlaceholderOf(props.capabilities.supportsTextInput)),
          imageUploadControl(h, props),
          Button(h, {
            props: {
              type: "submit",
              disabled: !canSendText || String.trim(props.draftText) === "",
            },
          })
            .class("btn btn-primary")
            .attr("data-testid", "send-text-btn")
            .children("Send"),
        ),
    ),
  )
}
