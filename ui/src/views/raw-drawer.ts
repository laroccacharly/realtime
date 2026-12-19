import { Array, Function, String } from "effect"
import type { Html } from "effect/ui/html"
import { Button, Drawer, Input } from "effect/ui/kit"

import type { RawEventEntry } from "#shared"
import { formatTimestamp } from "./format.ts"

export interface RawDrawerProps<M> {
  readonly open: boolean
  readonly events: ReadonlyArray<RawEventEntry>
  readonly filter: string
  readonly onOpen: () => M
  readonly onClose: () => M
  readonly onFilterChange: (value: string) => M
  readonly onClear: () => M
}

const filterEvents = (
  events: ReadonlyArray<RawEventEntry>,
  filter: string,
): ReadonlyArray<RawEventEntry> => {
  const needle = String.toLowerCase(String.trim(filter))
  if (needle === "") return events
  return Array.filter(
    events,
    (entry) =>
      String.includes(needle)(String.toLowerCase(entry.eventType)) ||
      String.includes(needle)(String.toLowerCase(entry.payload)),
  )
}

const directionLabel = (direction: RawEventEntry["direction"]): string => {
  if (direction === "in") return "IN"
  return "OUT"
}

const rawEventsList = <M>(h: Html.H<M>, visible: ReadonlyArray<RawEventEntry>) => {
  if (visible.length === 0) {
    return h.div.class("field-hint").children("No raw events yet.")
  }
  return Array.map(visible, (entry) =>
    h.div
      .key(entry.id)
      .class("raw-row")
      .attr("data-testid", "raw-event-row")
      .children(
        h.div.class("raw-row-head").children(
          h.span.class(`raw-dir ${entry.direction}`).children(directionLabel(entry.direction)),
          h.strong(entry.eventType),
          h.span.class("field-hint").children(formatTimestamp(entry.timestamp)),
        ),
        h.pre.class("raw-payload").children(entry.payload),
      ),
  )
}

// A closed drawer renders no rows, so it skips filtering the log on every render.
const visibleEvents = (
  open: boolean,
  events: ReadonlyArray<RawEventEntry>,
  filter: string,
): ReadonlyArray<RawEventEntry> => {
  if (!open) return []
  return filterEvents(events, filter)
}

export const RawEventDrawer = <M>(h: Html.H<M>, props: RawDrawerProps<M>) => {
  const visible = visibleEvents(props.open, props.events, props.filter)

  return Drawer(h, {
    key: "raw-events-drawer",
    props: {
      open: props.open,
      swipeDirection: "right",
    },
    onEmit: {
      RequestedOpen: () => props.onOpen(),
      RequestedClose: () => props.onClose(),
      Settled: Function.constUndefined,
      Snapped: Function.constUndefined,
    },
    view: (drawer) =>
      h.div(
        drawer
          .trigger(h.button.class("btn btn-sm"))
          .attr("data-testid", "raw-events-toggle")
          .children(`Events (${props.events.length})`),
        drawer.portal(h.div)?.children(
          drawer.backdrop(h.div.class("drawer-backdrop")),
          drawer.viewport(h.div.class("drawer-viewport")).children(
            drawer
              .popup(h.div.class("drawer-popup"))
              .attr("data-testid", "raw-events-drawer")
              .children(
                h.div.class("drawer-header").children(
                  drawer.title(h.h2.class("drawer-title")).children("Raw OpenRouter Events"),
                  drawer.close(h.button.class("btn btn-sm")).children("Close"),
                ),
                h.div.class("drawer-toolbar").children(
                  Input(h, {
                    props: { value: props.filter },
                    onUpdate: ({ value }) => props.onFilterChange(value),
                  })
                    .class("text-input")
                    .attr("placeholder", "Filter by event type or payload…"),
                  Button(h, { onPress: props.onClear() }).class("btn btn-sm").children("Clear"),
                ),
                drawer.content(h.div.class("drawer-content")).children(rawEventsList(h, visible)),
              ),
          ),
        ),
      ),
  })
}
