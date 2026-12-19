import { DateTime, Number, Option, String } from "effect"

import type { SessionUsage } from "#shared"

const twoDigit = (value: number): string => String.padStart(2, "0")(globalThis.String(value))

export const formatDuration = (totalSeconds: number): string => {
  const safe = Number.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${twoDigit(minutes)}:${twoDigit(seconds)}`
}

// Built once: constructing an Intl.DateTimeFormat costs far more than formatting with one.
const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

export const formatTimestamp = (iso: string): string =>
  Option.match(DateTime.make(iso), {
    onNone: () => iso,
    onSome: (instant) => DateTime.formatIntl(instant, timeFormat),
  })

export const formatDateTime = (iso: string): string =>
  Option.match(DateTime.make(iso), {
    onNone: () => iso,
    onSome: (instant) => DateTime.formatIntl(instant, dateTimeFormat),
  })

export const formatCost = (costDollars: number): string => `$${costDollars.toFixed(4)}`

export const formatUsageSummary = (usage: SessionUsage): string =>
  `${formatCost(usage.costDollars)} · ${usage.totalTokens} tok (${usage.inputTokens} in / ${usage.outputTokens} out)`
