import { Option } from "effect"
import { Flag } from "effect/cli"

import { DEFAULT_MODEL, DEFAULT_TEMPERATURE, type SessionSettings } from "#shared"
import { capabilitiesFor, sanitizeSettings } from "../realtime/index.ts"

export const voiceFlags = {
  model: Flag.String("model").pipe(
    Flag.withDefault(DEFAULT_MODEL),
    Flag.withDescription("Realtime model slug"),
  ),
  voice: Flag.String("voice").pipe(
    Flag.optional,
    Flag.withDescription("Output voice name"),
  ),
}

export const voiceSettings = (
  model: string,
  voice: Option.Option<string>,
  instructions: string,
): SessionSettings => {
  const capabilities = capabilitiesFor(model)
  return sanitizeSettings(
    {
      model,
      instructions,
      voice: Option.getOrElse(voice, () => capabilities.defaultVoice),
      outputModality: "audio",
      turnDetection: "server_vad",
      temperature: DEFAULT_TEMPERATURE,
      toolsEnabled: capabilities.supportsTools,
    },
    capabilities,
  )
}
