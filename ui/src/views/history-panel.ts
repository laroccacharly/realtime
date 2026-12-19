import { Array, Option } from "effect"
import type { Html } from "effect/ui/html"

import {
  type SessionDetail,
  type SessionSummary,
  type ToolCallRecord,
  type TranscriptItem,
  transcriptText,
} from "#shared"
import { formatCost, formatDateTime, formatTimestamp, formatUsageSummary } from "./format.ts"
import { mergeTimeline } from "./timeline.ts"

export interface HistoryPanelProps<M> {
  readonly sessions: ReadonlyArray<SessionSummary>
  readonly loading: boolean
  readonly selectedId: Option.Option<string>
  readonly detail: Option.Option<SessionDetail>
  readonly detailLoading: boolean
  readonly onSelect: (id: string) => M
}

const rowClass = (selected: boolean): string => {
  if (selected) return "history-item active"
  return "history-item"
}

const listPlaceholder = <M>(h: Html.H<M>, loading: boolean, count: number) => {
  if (count > 0) return false as const
  if (loading) return h.div.class("field-hint").children("Loading sessions…")
  return h.div.class("field-hint").children("No recorded sessions yet.")
}

const detailPlaceholderTitle = (loading: boolean): string => {
  if (loading) return "Loading session…"
  return "Select a session"
}

const transcriptStatusBadge = <M>(h: Html.H<M>, status: TranscriptItem["status"]) => {
  if (status === "done") return false as const
  return h.span(status)
}

const timelineSection = <M>(
  h: Html.H<M>,
  transcripts: ReadonlyArray<TranscriptItem>,
  toolCalls: ReadonlyArray<ToolCallRecord>,
) => {
  if (transcripts.length === 0 && toolCalls.length === 0) {
    return h.div.class("field-hint").children("No transcript items recorded.")
  }
  return Array.map(mergeTimeline(transcripts, toolCalls), (entry) => {
    if (entry.kind === "tool") return historyToolCard(h, entry.call)
    return h.article.key(entry.item.id).class(`msg-card ${entry.item.role}`).children(
      h.div.class("msg-meta").children(
        h.span(entry.item.role),
        h.span(formatTimestamp(entry.item.createdAt)),
        transcriptStatusBadge(h, entry.item.status),
      ),
      h.div.class("msg-text").children(transcriptText(entry.item)),
    )
  })
}

const historyToolCard = <M>(h: Html.H<M>, call: ToolCallRecord) =>
  h.article.key(call.callId).class("tool-card").children(
    h.div.class("tool-header").children(`${call.name} [${call.status}]`),
    h.div.class("tool-body").children(`args: ${call.argumentsJson}`),
    Option.match(call.outputJson, {
      onNone: () => false as const,
      onSome: (output) => h.div.class("tool-body").children(`output: ${output}`),
    }),
  )

export const HistoryPanel = <M>(h: Html.H<M>, props: HistoryPanelProps<M>) =>
  h.div.class("history-layout").attr("data-testid", "history-view").children(
    h.aside.class("history-list").children(
      h.h2.class("pane-heading").children(`Saved sessions (${props.sessions.length})`),
      listPlaceholder(h, props.loading, props.sessions.length),
      Array.map(props.sessions, (session) => {
        const isSelected = Option.contains(props.selectedId, session.id)
        const closeText = Option.match(session.closeReason, {
          onNone: () => "Active",
          onSome: (reason) => `Closed: ${reason}`,
        })
        return h.button
          .key(session.id)
          .class(rowClass(isSelected))
          .attr("type", "button")
          .attr("data-testid", "history-session-row")
          .on("click", () => props.onSelect(session.id))
          .children(
            h.div.class("history-model").children(session.model),
            h.div
              .class("history-meta")
              .children(
                `${formatDateTime(session.startedAt)} · ${session.transcriptCount} msgs · ${session.toolCallCount} tools · ${formatCost(session.usage.costDollars)}`,
              ),
            h.div.class("field-hint").children(closeText),
          )
      }),
    ),
    h.section.class("history-detail").children(
      Option.match(props.detail, {
        onNone: () =>
          h.div.class("empty-stage").children(
            h.h2(detailPlaceholderTitle(props.detailLoading)),
            h.p(
              "Choose any past session on the left to inspect its transcript, tool calls, errors, and token usage.",
            ),
          ),
        onSome: (detail) =>
          h.div.class("field-group").children(
            h.div.class("stage-bar").children(
              h.div.class("voice-row").children(
                h.strong(detail.session.model),
                h.span.class("pill").children(detail.session.settings.voice),
                h.span.class("pill").children(detail.session.settings.turnDetection),
              ),
              h.div.class("stage-metrics").children(formatUsageSummary(detail.session.usage)),
            ),
            timelineSection(h, detail.transcripts, detail.toolCalls),
            Array.map(detail.errors, (error, index) =>
              h.div.key(`hist-err-${index}`).class("error-banner").children(
                `${Option.getOrElse(error.code, () => "error")}: ${error.message}`,
              ),
            ),
          ),
      }),
    ),
  )
