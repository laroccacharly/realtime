import { Array, Function, Option } from "effect"
import type { Html } from "effect/ui/html"
import { Button, Field, Slider, Switch } from "effect/ui/kit"

import {
  MAX_TEMPERATURE,
  MIN_TEMPERATURE,
  type ModelCapabilities,
  type OutputModality,
  type RealtimeModel,
  type SessionSettings,
  type TurnDetectionMode,
} from "#shared"
import { KitSelectField, type SelectOption } from "./select-field.ts"

const MODALITY_LABELS: Readonly<Record<OutputModality, string>> = {
  audio: "Audio + transcript",
  text: "Text only",
}

const TURN_LABELS: Readonly<Record<TurnDetectionMode, string>> = {
  server_vad: "Server VAD (automatic)",
  semantic_vad: "Semantic VAD",
  manual: "Manual (commit button)",
}

const parseModality = (value: string): OutputModality => {
  if (value === "text") return "text"
  return "audio"
}

const parseTurnMode = (value: string): TurnDetectionMode => {
  if (value === "semantic_vad" || value === "manual") return value
  return "server_vad"
}

const modelLabel = (loading: boolean): string => {
  if (loading) return "Model (loading…)"
  return "Model"
}

const settingsLabel = (open: boolean): string => {
  if (open) return "Back to studio"
  return "Settings"
}

const connectLabel = (connecting: boolean): string => {
  if (connecting) return "Connecting…"
  return "Start session"
}

const modelItemsOf = (
  models: ReadonlyArray<RealtimeModel>,
  fallbackModel: string,
): ReadonlyArray<SelectOption> => {
  if (models.length === 0) {
    return [{ value: fallbackModel, label: fallbackModel }]
  }
  return Array.map(models, (model) => ({ value: model.id, label: model.id }))
}

interface SettingsPanelProps<M> {
  readonly models: ReadonlyArray<RealtimeModel>
  readonly modelsLoading: boolean
  readonly modelsError: Option.Option<string>
  readonly settings: SessionSettings
  readonly capabilities: ModelCapabilities
  readonly connected: boolean
  readonly connecting: boolean
  readonly settingsOpen: boolean
  readonly onToggleSettings: () => M
  readonly openSelect: Option.Option<string>
  readonly onOpenSelect: (id: string) => M
  readonly onCloseSelect: () => M
  readonly onPickModel: (model: string) => M
  readonly onPickVoice: (voice: string) => M
  readonly onPickOutputModality: (modality: OutputModality) => M
  readonly onPickTurnDetection: (mode: TurnDetectionMode) => M
  readonly onChangeTemperature: (value: number) => M
  readonly onToggleTools: (enabled: boolean) => M
  readonly onChangeInstructions: (value: string) => M
  readonly onConnect: () => M
  readonly onDisconnect: () => M
  readonly onApplySettings: () => M
}

const temperatureSection = <M>(
  h: Html.H<M>,
  props: SettingsPanelProps<M>,
  locked: boolean,
) => {
  if (!props.capabilities.supportsTemperature) return false as const
  return Field(h, {
    key: "field-temperature",
    props: { disabled: locked },
    view: (field) =>
      field.root(h.div.class("field-group")).children(
        h.div.class("field-label").children(
          field.label(h.label).children("Temperature"),
          h.span.class("field-hint").children(props.settings.temperature.toFixed(2)),
        ),
        Slider(h, {
          key: "slider-temperature",
          props: {
            value: props.settings.temperature,
            min: MIN_TEMPERATURE,
            max: MAX_TEMPERATURE,
            step: 0.05,
            disabled: field.disabled,
          },
          onEmit: {
            Moved: ({ value }) => props.onChangeTemperature(globalThis.Number(value)),
            Committed: Function.constUndefined,
          },
          view: (slider) =>
            slider.root(h.div.class("slider-root")).children(
              slider.control(h.div.class("slider-control")).children(
                slider.track(h.div.class("slider-track")).children(
                  slider.indicator(h.div.class("slider-indicator")),
                  slider.thumb({
                    element: h.div.class("slider-thumb"),
                    input: field.control(h.input).attr("name", "temperature"),
                  }),
                ),
              ),
            ),
        }),
      ),
  })
}

const toolsSection = <M>(h: Html.H<M>, props: SettingsPanelProps<M>, locked: boolean) => {
  if (!props.capabilities.supportsTools) {
    return h.div.class("capability-note").children("Tools are not supported by this model.")
  }
  return Switch(h, {
    props: {
      checked: props.settings.toolsEnabled,
      disabled: locked,
      name: "toolsEnabled",
    },
    onToggle: ({ checked }) => props.onToggleTools(checked),
    view: (parts) =>
      h.label.class("switch-row").children(
        h.span.class("field-label").children("Built-in demo tools"),
        parts
          .root(h.button.class("switch-root"))
          .children(parts.thumb(h.span.class("switch-thumb"))),
      ),
  })
}

const primarySessionButton = <M>(h: Html.H<M>, props: SettingsPanelProps<M>) => {
  if (props.connected) {
    return Button(h, { onPress: props.onDisconnect() })
      .class("btn btn-danger")
      .attr("data-testid", "session-stop-btn")
      .children("End session")
  }
  return Button(h, {
    props: { disabled: props.connecting },
    onPress: props.onConnect(),
  })
    .class("btn btn-primary")
    .attr("data-testid", "session-start-btn")
    .children(connectLabel(props.connecting))
}

const applySettingsButton = <M>(h: Html.H<M>, props: SettingsPanelProps<M>) => {
  if (!props.connected || props.capabilities.configureOnce) return false as const
  return Button(h, { onPress: props.onApplySettings() })
    .class("btn")
    .attr("data-testid", "session-apply-btn")
    .children("Update live settings")
}

const configureOnceNotice = <M>(h: Html.H<M>, configureOnce: boolean) => {
  if (!configureOnce) return false as const
  return h.div
    .class("capability-note")
    .children("This model locks settings at session start. Reconnect to change them.")
}

const instructionsInput = <M>(h: Html.H<M>, value: string, locked: boolean, onChange: (v: string) => M) => {
  const base = h.textarea
    .class("textarea")
    .attr("id", "instructions-input")
    .value(value)
    .on("input", ({ value: next }) => onChange(next))
  if (locked) return base.attr("disabled", "")
  return base
}

export const SettingsPanel = <M>(h: Html.H<M>, props: SettingsPanelProps<M>) => {
  const locked = props.connected && props.capabilities.configureOnce
  const modelItems = modelItemsOf(props.models, props.settings.model)
  const voiceItems = Array.map(props.capabilities.voices, (voice) => ({
    value: voice,
    label: voice,
  }))
  const modalityItems = Array.map(props.capabilities.outputModalities, (modality) => ({
    value: modality,
    label: MODALITY_LABELS[modality],
  }))
  const turnItems = Array.map(props.capabilities.turnDetectionModes, (mode) => ({
    value: mode,
    label: TURN_LABELS[mode],
  }))

  return h.aside.class("settings-pane").children(
    h.div.class("settings-fields").attr("id", "settings-fields").children(
      h.h2.class("pane-heading").children("Session configuration"),
      Option.match(props.modelsError, {
        onNone: () => false as const,
        onSome: (message) => h.div.class("error-banner").children(message),
      }),
      KitSelectField(h, {
        key: "model",
        name: "model",
        label: modelLabel(props.modelsLoading),
        value: props.settings.model,
        open: Option.contains(props.openSelect, "model"),
        disabled: props.connected || props.connecting,
        items: modelItems,
        onOpen: () => props.onOpenSelect("model"),
        onClose: props.onCloseSelect,
        onPick: props.onPickModel,
      }),
      KitSelectField(h, {
        key: "voice",
        name: "voice",
        label: "Voice",
        value: props.settings.voice,
        open: Option.contains(props.openSelect, "voice"),
        disabled: locked,
        items: voiceItems,
        onOpen: () => props.onOpenSelect("voice"),
        onClose: props.onCloseSelect,
        onPick: props.onPickVoice,
      }),
      KitSelectField(h, {
        key: "modality",
        name: "outputModality",
        label: "Output modality",
        value: props.settings.outputModality,
        open: Option.contains(props.openSelect, "modality"),
        disabled: locked || modalityItems.length <= 1,
        items: modalityItems,
        onOpen: () => props.onOpenSelect("modality"),
        onClose: props.onCloseSelect,
        onPick: (value) => props.onPickOutputModality(parseModality(value)),
      }),
      KitSelectField(h, {
        key: "turn-detection",
        name: "turnDetection",
        label: "Turn detection",
        value: props.settings.turnDetection,
        open: Option.contains(props.openSelect, "turn-detection"),
        disabled: locked || turnItems.length <= 1,
        items: turnItems,
        onOpen: () => props.onOpenSelect("turn-detection"),
        onClose: props.onCloseSelect,
        onPick: (value) => props.onPickTurnDetection(parseTurnMode(value)),
      }),
      temperatureSection(h, props, locked),
      toolsSection(h, props, locked),
      h.div.class("field-group").children(
        h.label.class("field-label").attr("for", "instructions-input").children("Instructions"),
        instructionsInput(h, props.settings.instructions, locked, props.onChangeInstructions),
      ),
      configureOnceNotice(h, props.capabilities.configureOnce),
      applySettingsButton(h, props),
    ),
    h.div.class("settings-actions").children(
      Button(h, { onPress: props.onToggleSettings() })
        .class("btn settings-toggle")
        .attr("aria-expanded", `${props.settingsOpen}`)
        .attr("aria-controls", "settings-fields")
        .children(settingsLabel(props.settingsOpen)),
      primarySessionButton(h, props),
    ),
  )
}
