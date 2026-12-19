import { Array, Order } from "effect"

import type { ToolCallRecord, TranscriptItem } from "#shared"

export type TimelineEntry =
  | { readonly kind: "transcript"; readonly createdAt: string; readonly item: TranscriptItem }
  | { readonly kind: "tool"; readonly createdAt: string; readonly call: ToolCallRecord }

// ISO timestamps sort as strings; the sort is stable, so same-time entries keep arrival order.
const byCreatedAt = Order.mapInput(Order.String, (entry: TimelineEntry) => entry.createdAt)

export const mergeTimeline = (
  transcripts: ReadonlyArray<TranscriptItem>,
  toolCalls: ReadonlyArray<ToolCallRecord>,
): ReadonlyArray<TimelineEntry> =>
  Array.sort(
    [
      ...Array.map(transcripts, (item) => ({ kind: "transcript" as const, createdAt: item.createdAt, item })),
      ...Array.map(toolCalls, (call) => ({ kind: "tool" as const, createdAt: call.createdAt, call })),
    ],
    byCreatedAt,
  )
