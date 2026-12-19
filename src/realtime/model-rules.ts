import { Array, Option, String } from "effect"

import type { ModelCapabilities, OutputModality, TurnDetectionMode } from "#shared"

// The provider picks the voice: Gemini Live Duplex closes the session on every voice name we tried.
export const PROVIDER_DEFAULT_VOICE = "default"

const OPENAI_VOICES = ["marin", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse", "cedar"]
const GEMINI_VOICES = ["Puck", "Charon", "Kore", "Fenrir", "Aoede"]
const XAI_VOICES = ["Ara", "Rex", "Sal", "Eve", "Leo"]
const AZURE_REALTIME_VOICES = ["ava", "alloy", "echo", "shimmer"]
const AZURE_FLASH_VOICES = ["en-US-AvaNeural", "en-US-AndrewNeural", "en-US-EmmaNeural"]
const QWEN_VOICES = ["Cherry", "Serena", "Ethan", "Chelsie"]
const ELEVENLABS_VOICES = ["alloy", "aria", "rachel", "adam"]

const VAD_OR_MANUAL: ReadonlyArray<TurnDetectionMode> = ["server_vad", "manual"]

const outputModalitiesOf = (outputModalities?: ReadonlyArray<string>): ReadonlyArray<OutputModality> => {
  if (outputModalities === undefined || Array.contains(outputModalities, "text")) return ["audio", "text"]
  return ["audio"]
}

// Without the models list, only the default model is known to take images.
const supportsImages = (modelId: string, inputModalities?: ReadonlyArray<string>): boolean => {
  if (inputModalities === undefined) return modelId === "openai/gpt-realtime-2.1"
  return Array.contains(inputModalities, "image")
}

// OpenAI Realtime as relayed unchanged; the families below list only where they differ.
const openAiRealtime = (
  modelId: string,
  inputModalities?: ReadonlyArray<string>,
  outputModalities?: ReadonlyArray<string>,
): ModelCapabilities => ({
  outputModalities: outputModalitiesOf(outputModalities),
  turnDetectionModes: ["server_vad", "semantic_vad", "manual"],
  voices: OPENAI_VOICES,
  defaultVoice: "marin",
  supportsTools: true,
  autoContinueAfterTool: false,
  supportsCancel: true,
  supportsTruncate: true,
  supportsTemperature: true,
  supportsTextInput: true,
  supportsImageInput: supportsImages(modelId, inputModalities),
  supportsInputTranscription: false,
  hasOutputTranscript: true,
  configureOnce: false,
  commitStartsResponse: false,
})

// Gemini Live: audio out, settings fixed at the first update, no cancel or truncate, and it continues after tools itself.
const GEMINI_LIVE: Partial<ModelCapabilities> = {
  outputModalities: ["audio"],
  turnDetectionModes: VAD_OR_MANUAL,
  voices: GEMINI_VOICES,
  defaultVoice: "Puck",
  autoContinueAfterTool: true,
  supportsCancel: false,
  supportsTruncate: false,
  supportsTemperature: false,
  hasOutputTranscript: false,
  configureOnce: true,
  commitStartsResponse: true,
}

// Full duplex: always listening, takes no text or image turns, and transcribes both sides.
const GEMINI_LIVE_DUPLEX: Partial<ModelCapabilities> = {
  ...GEMINI_LIVE,
  turnDetectionModes: ["server_vad"],
  voices: [PROVIDER_DEFAULT_VOICE],
  defaultVoice: PROVIDER_DEFAULT_VOICE,
  supportsTextInput: false,
  supportsImageInput: false,
  supportsInputTranscription: true,
  hasOutputTranscript: true,
  commitStartsResponse: false,
}

const META_MUSE: Partial<ModelCapabilities> = {
  outputModalities: ["audio"],
  turnDetectionModes: VAD_OR_MANUAL,
  voices: [PROVIDER_DEFAULT_VOICE],
  defaultVoice: PROVIDER_DEFAULT_VOICE,
  supportsTools: false,
  supportsTruncate: false,
  supportsTemperature: false,
  supportsTextInput: false,
  supportsImageInput: false,
  supportsInputTranscription: true,
  configureOnce: true,
}

// First matching prefix wins, so the narrower prefix comes first.
const FAMILIES: ReadonlyArray<readonly [prefix: string, rules: Partial<ModelCapabilities>]> = [
  ["google/gemini-live-duplex-", GEMINI_LIVE_DUPLEX],
  ["google/gemini-", GEMINI_LIVE],
  ["meta/muse-", META_MUSE],
  ["x-ai/", { outputModalities: ["audio"], turnDetectionModes: VAD_OR_MANUAL, voices: XAI_VOICES, defaultVoice: "Ara" }],
  ["elevenlabs/realtime-", { turnDetectionModes: VAD_OR_MANUAL, voices: ELEVENLABS_VOICES, defaultVoice: "alloy" }],
  // It rejects session.temperature, although the models list offers it.
  [
    "microsoft/realtime-flash-",
    {
      turnDetectionModes: VAD_OR_MANUAL,
      voices: AZURE_FLASH_VOICES,
      defaultVoice: "en-US-AvaNeural",
      supportsTemperature: false,
    },
  ],
  ["microsoft/", { turnDetectionModes: VAD_OR_MANUAL, voices: AZURE_REALTIME_VOICES, defaultVoice: "ava" }],
  ["qwen/", { turnDetectionModes: VAD_OR_MANUAL, voices: QWEN_VOICES, defaultVoice: "Cherry" }],
]

export const capabilitiesFor = (
  modelId: string,
  inputModalities?: ReadonlyArray<string>,
  outputModalities?: ReadonlyArray<string>,
): ModelCapabilities => {
  const base = openAiRealtime(modelId, inputModalities, outputModalities)
  const family = Array.findFirst(FAMILIES, ([prefix]) => String.startsWith(prefix)(modelId))
  return Option.match(family, {
    onNone: () => base,
    onSome: ([, rules]) => ({ ...base, ...rules }),
  })
}
