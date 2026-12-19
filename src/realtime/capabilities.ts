import { Array, Number, Schema } from "effect"

import {
  AUDIO_SAMPLE_RATE,
  DEFAULT_TEMPERATURE,
  MAX_TEMPERATURE,
  MIN_TEMPERATURE,
  type ModelCapabilities,
  type OutputModality,
  type SessionSettings,
  type TurnDetectionMode,
} from "#shared"
import type { RealtimeFunctionTool } from "../tools/index.ts"
import { PROVIDER_DEFAULT_VOICE } from "./model-rules.ts"

const clampTemperature = (value: number): number => {
  if (!globalThis.Number.isFinite(value)) return DEFAULT_TEMPERATURE
  return Number.round(Number.clamp(value, { minimum: MIN_TEMPERATURE, maximum: MAX_TEMPERATURE }), 2)
}

const pickOutputModality = (
  requested: OutputModality,
  allowed: ReadonlyArray<OutputModality>,
): OutputModality => {
  if (Array.contains(allowed, requested)) return requested
  return allowed[0] ?? "audio"
}

const pickTurnDetection = (
  requested: TurnDetectionMode,
  allowed: ReadonlyArray<TurnDetectionMode>,
): TurnDetectionMode => {
  if (Array.contains(allowed, requested)) return requested
  return allowed[0] ?? "server_vad"
}

const pickVoice = (requested: string, capabilities: ModelCapabilities): string => {
  if (requested !== "" && Array.contains(capabilities.voices, requested)) {
    return requested
  }
  return capabilities.defaultVoice
}

export const sanitizeSettings = (
  settings: SessionSettings,
  capabilities: ModelCapabilities,
): SessionSettings => ({
  model: settings.model,
  instructions: settings.instructions,
  voice: pickVoice(settings.voice, capabilities),
  outputModality: pickOutputModality(settings.outputModality, capabilities.outputModalities),
  turnDetection: pickTurnDetection(settings.turnDetection, capabilities.turnDetectionModes),
  temperature: clampTemperature(settings.temperature),
  toolsEnabled: capabilities.supportsTools && settings.toolsEnabled,
})

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json))

const turnDetectionWire = (mode: TurnDetectionMode): Schema.Json => {
  if (mode === "manual") {
    // OpenAI Realtime GA wire format requires JSON null to disable VAD.
    // oxlint-disable-next-line ts-lint/no-null
    return null
  }
  return { type: mode }
}

const toWireTool = (tool: RealtimeFunctionTool): Schema.JsonObject => {
  const parameters: Record<string, Schema.Json> = {
    type: tool.parameters.type,
    properties: tool.parameters.properties,
  }
  if (tool.parameters.required !== undefined) {
    parameters["required"] = [...tool.parameters.required]
  }
  return {
    type: tool.type,
    name: tool.name,
    description: tool.description,
    parameters,
  }
}

export const buildSessionUpdatePayload = (
  settings: SessionSettings,
  capabilities: ModelCapabilities,
  tools: ReadonlyArray<RealtimeFunctionTool>,
): Schema.JsonObject => {
  const clean = sanitizeSettings(settings, capabilities)

  const inputAudio: Record<string, Schema.Json> = {
    format: { type: "audio/pcm", rate: AUDIO_SAMPLE_RATE },
    turn_detection: turnDetectionWire(clean.turnDetection),
  }

  if (capabilities.supportsInputTranscription) {
    inputAudio["transcription"] = {}
  }

  const outputAudio: Record<string, Schema.Json> = {
    format: { type: "audio/pcm", rate: AUDIO_SAMPLE_RATE },
  }
  if (clean.voice !== PROVIDER_DEFAULT_VOICE) {
    outputAudio["voice"] = clean.voice
  }

  const session: Record<string, Schema.Json> = {
    type: "realtime",
    instructions: clean.instructions,
    output_modalities: [clean.outputModality],
    audio: {
      input: inputAudio,
      output: outputAudio,
    },
  }

  if (capabilities.supportsTemperature) {
    session["temperature"] = clean.temperature
  }

  if (capabilities.supportsTools) {
    if (clean.toolsEnabled && tools.length > 0) {
      session["tools"] = Array.map(tools, toWireTool)
      session["tool_choice"] = "auto"
    } else {
      session["tools"] = []
      session["tool_choice"] = "none"
    }
  }

  return {
    type: "session.update",
    session,
  }
}

export const encodeSessionUpdate = (
  settings: SessionSettings,
  capabilities: ModelCapabilities,
  tools: ReadonlyArray<RealtimeFunctionTool>,
): string => encodeJson(buildSessionUpdatePayload(settings, capabilities, tools))
