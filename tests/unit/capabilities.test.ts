import { describe, expect, it } from "bun:test"
import { Array, Schema } from "effect"

import { DEFAULT_MODEL, type SessionSettings } from "#shared"
import {
  buildSessionUpdatePayload,
  capabilitiesFor,
  normalizeRealtimeModels,
  sanitizeSettings,
} from "../../src/realtime/index.ts"
import { DEMO_TOOLS } from "../../src/tools/index.ts"

const baseSettings = (model: string): SessionSettings => ({
  model,
  instructions: "Be concise.",
  voice: "marin",
  outputModality: "text",
  turnDetection: "manual",
  temperature: 1.5,
  toolsEnabled: true,
})

describe("realtime model capabilities", () => {
  it("keeps only OpenAI Realtime protocol models and sorts the default model first", () => {
    const model = (id: string, eventSchema: string, input: ReadonlyArray<string>) => ({
      id,
      input_modalities: Array.map(input, (type) => ({ type })),
      output_modalities: [{ type: "audio" }],
      endpoints: [{ event_schema: eventSchema }],
    })
    const normalized = normalizeRealtimeModels([
      model("google/gemini-3.8-live", "openai_realtime", ["audio", "image"]),
      model("openai/gpt-live-1", "gpt_live", ["audio", "text"]),
      model("elevenlabs/scribe-v2-realtime", "elevenlabs_scribe", ["audio"]),
      model("inworld-ai/inworld-stt-1", "inworld_stt", ["audio"]),
      model(DEFAULT_MODEL, "openai_realtime", ["audio", "text", "image"]),
    ])

    expect(Array.map(normalized, (m) => m.id)).toEqual([DEFAULT_MODEL, "google/gemini-3.8-live"])
    expect(normalized[0]?.capabilities.supportsImageInput).toBe(true)
    expect(normalized[1]?.capabilities.supportsImageInput).toBe(true)
  })

  it("enforces Gemini Live constraints in capabilities and session.update", () => {
    const caps = capabilitiesFor("google/gemini-3.8-live", ["audio", "text"], ["audio"])
    expect(caps.outputModalities).toEqual(["audio"])
    expect(caps.supportsCancel).toBe(false)
    expect(caps.supportsTruncate).toBe(false)
    expect(caps.configureOnce).toBe(true)
    expect(caps.autoContinueAfterTool).toBe(true)
    expect(caps.commitStartsResponse).toBe(true)

    const clean = sanitizeSettings(baseSettings("google/gemini-3.8-live"), caps)
    expect(clean.outputModality).toBe("audio")
    expect(clean.voice).toBe("Puck")
    expect(clean.temperature).toBe(1.2)

    const payload = buildSessionUpdatePayload(
      baseSettings("google/gemini-3.8-live"),
      caps,
      DEMO_TOOLS,
    )
    const session = payload["session"] as Schema.JsonObject
    expect(payload["type"]).toBe("session.update")
    expect(session["type"]).toBe("realtime")
    expect(session["output_modalities"]).toEqual(["audio"])
    expect("temperature" in session).toBe(false)
    expect(session["tools"]).toBeDefined()
  })

  it("omits tools on Meta Muse and locks turn detection on Gemini Duplex", () => {
    const metaCaps = capabilitiesFor("meta/muse-realtime-voice-1.0")
    expect(metaCaps.supportsTools).toBe(false)
    expect(metaCaps.configureOnce).toBe(true)
    const metaPayload = buildSessionUpdatePayload(
      baseSettings("meta/muse-realtime-voice-1.0"),
      metaCaps,
      DEMO_TOOLS,
    )
    const metaSession = metaPayload["session"] as Schema.JsonObject
    expect("tools" in metaSession).toBe(false)

    const duplexCaps = capabilitiesFor("google/gemini-live-duplex-1")
    expect(duplexCaps.turnDetectionModes).toEqual(["server_vad"])
    expect(duplexCaps.supportsTextInput).toBe(false)
    const duplexClean = sanitizeSettings(baseSettings("google/gemini-live-duplex-1"), duplexCaps)
    expect(duplexClean.turnDetection).toBe("server_vad")
  })

  it("omits the fields providers reject: duplex voice, realtime-flash temperature", () => {
    const sessionOf = (model: string) =>
      buildSessionUpdatePayload(baseSettings(model), capabilitiesFor(model), DEMO_TOOLS)[
        "session"
      ] as Schema.JsonObject
    const duplexOutput = (sessionOf("google/gemini-live-duplex-1")["audio"] as Schema.JsonObject)[
      "output"
    ] as Schema.JsonObject
    expect("voice" in duplexOutput).toBe(false)
    expect("temperature" in sessionOf("microsoft/realtime-flash-1")).toBe(false)
    expect("temperature" in sessionOf("microsoft/azure-realtime")).toBe(true)
  })
})
