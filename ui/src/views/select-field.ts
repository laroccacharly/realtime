import { Array, Function } from "effect"
import type { Html } from "effect/ui/html"
import { Field, Select } from "effect/ui/kit"

export interface SelectOption {
  readonly value: string
  readonly label: string
}

export interface KitSelectFieldProps<M> {
  readonly key: string
  readonly name: string
  readonly label: string
  readonly value: string
  readonly open: boolean
  readonly disabled?: boolean
  readonly items: ReadonlyArray<SelectOption>
  readonly onOpen: () => M
  readonly onClose: () => M
  readonly onPick: (value: string) => M
}

export const KitSelectField = <M>(h: Html.H<M>, props: KitSelectFieldProps<M>) =>
  Field(h, {
    key: `field-${props.key}`,
    props: { filled: true, disabled: props.disabled ?? false },
    view: (field) =>
      Select(h, {
        key: `select-${props.key}`,
        props: {
          open: props.open,
          value: props.value,
          items: props.items,
          name: props.name,
          disabled: field.disabled,
        },
        onEmit: {
          RequestedOpen: () => props.onOpen(),
          RequestedClose: () => props.onClose(),
          Picked: ({ value }) => props.onPick(globalThis.String(value)),
          Settled: Function.constUndefined,
        },
        view: (select) =>
          field.root(h.div.class("field-group")).children(
            select.label(h.div.class("field-label")).children(props.label),
            field.focusWithin(h.div).children(
              select
                .trigger(field.member(h.button.class("select-trigger")))
                .attr("data-testid", `select-${props.key}`)
                .children(
                  select.value(h.span.class("select-value")),
                  select.icon(h.span).children("▾"),
                ),
              select.positioner(h.div.class("select-positioner")).children(
                select.popup(h.div.class("select-popup")).children(
                  Array.map(props.items, (item) =>
                    select
                      .item({ element: h.div.class("select-item"), value: item.value })
                      .children(
                        select.itemText(h.div).children(item.label),
                        select.itemIndicator({ element: h.span, value: item.value })?.children("✓"),
                      ),
                  ),
                ),
              ),
            ),
          ),
      }),
  })
