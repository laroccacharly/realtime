import { describe, expect, it } from "bun:test"
import { Array, Option, Result, Schema, String } from "effect"

import { AUDIO_SAMPLE_RATE } from "#shared"
import { encodeWav } from "../../src/audio/pcm.ts"
import {
  addUsage,
  cancelToolCalls,
  decodeOpenRouterEvent,
  formatRawPayload,
  initialRuntimeState,
  isFatalErrorCode,
  queuePendingToolCall,
  resolveResponseToolCalls,
  shouldContinueAfterTools,
} from "../../src/realtime/index.ts"
import {
  evaluateExpression,
  formatTimeForMillis,
  normalizeDiceParams,
} from "../../src/tools/index.ts"

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json))

describe("codec, state machine, tools, and PCM helpers", () => {
  it("decodes known OpenRouter events and safely ignores unknown ones", () => {
    const keepalive = decodeOpenRouterEvent('{"type":"openrouter.keepalive"}')
    expect(keepalive.event.type).toBe("openrouter.keepalive")

    const unknown = decodeOpenRouterEvent('{"type":"vendor.custom_event","x":1}')
    expect(unknown.event.type).toBe("unknown")
    expect(unknown.eventType).toBe("vendor.custom_event")

    const badJson = decodeOpenRouterEvent("not-json")
    expect(badJson.event.type).toBe("unknown")

    expect(isFatalErrorCode(Option.some("unsupported_option"))).toBe(false)
    expect(isFatalErrorCode(Option.some("session_option_ignored"))).toBe(false)
    expect(isFatalErrorCode(Option.some("budget_exhausted"))).toBe(true)
    expect(isFatalErrorCode(Option.some("client_frame_rejected"))).toBe(true)
    expect(isFatalErrorCode(Option.none())).toBe(false)
  })

  it("redacts huge base64 audio payloads in raw event viewer output", () => {
    const bigAudio = String.repeat(500)("A")
    const formatted = formatRawPayload(
      encodeJson({ type: "response.output_audio.delta", item_id: "i1", delta: bigAudio }),
    )
    expect(formatted).toContain("[delta: 500 chars]")
    expect(formatted).toContain("response.output_audio.delta")
  })

  it("runs tools only when response.done matches and is completed, respecting cancellations", () => {
    let state = initialRuntimeState()
    state = queuePendingToolCall(state, {
      callId: "c1",
      responseId: "r1",
      name: "calculate",
      argumentsJson: '{"expression":"1+1"}',
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    state = queuePendingToolCall(state, {
      callId: "c2",
      responseId: "r2",
      name: "roll_dice",
      argumentsJson: "{}",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const cancelled = resolveResponseToolCalls(state, "r1", "cancelled")
    expect(cancelled.runnable.length).toBe(0)
    expect(Array.map(cancelled.dropped, (c) => c.callId)).toEqual(["c1"])

    const afterCancelEvent = cancelToolCalls(cancelled.state, ["c2"])
    const completed = resolveResponseToolCalls(afterCancelEvent, "r2", "completed")
    expect(completed.runnable.length).toBe(0)

    expect(
      shouldContinueAfterTools({
        autoContinueAfterTool: false,
        turnGenerationBefore: 1,
        turnGenerationAfter: 1,
        sentAnyOutput: true,
      }),
    ).toBe(true)
    expect(
      shouldContinueAfterTools({
        autoContinueAfterTool: true,
        turnGenerationBefore: 1,
        turnGenerationAfter: 1,
        sentAnyOutput: true,
      }),
    ).toBe(false)
    expect(
      shouldContinueAfterTools({
        autoContinueAfterTool: false,
        turnGenerationBefore: 1,
        turnGenerationAfter: 2,
        sentAnyOutput: true,
      }),
    ).toBe(false)

    const usage = addUsage(
      state.usage,
      Option.some({
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
        input_token_details: { audio_tokens: 4, text_tokens: 6 },
        output_token_details: { audio_tokens: 20 },
      }),
    )
    expect(usage.totalTokens).toBe(30)
    expect(usage.inputAudioTokens).toBe(4)
    expect(usage.outputAudioTokens).toBe(20)
  })

  it("evaluates arithmetic expressions safely and validates dice and time tools", () => {
    expect(evaluateExpression("(14 * 3) + sqrt(16)")).toEqual(Result.succeed(46))
    expect(evaluateExpression("2 ^ 3 ^ 2")).toEqual(Result.succeed(512))
    expect(evaluateExpression("max(3, 9, 5) - min(2, 8)")).toEqual(Result.succeed(7))
    expect(Result.isFailure(evaluateExpression("10 / 0"))).toBe(true)
    expect(Result.isFailure(evaluateExpression("alert(1)"))).toBe(true)

    expect(normalizeDiceParams(20, 2)).toEqual(Result.succeed({ sides: 20, count: 2 }))
    expect(Result.isFailure(normalizeDiceParams(1, 1))).toBe(true)
    expect(Result.isFailure(normalizeDiceParams(6, 50))).toBe(true)

    const formatted = formatTimeForMillis(0, "UTC")
    expect(Result.isSuccess(formatted)).toBe(true)
    expect(Result.isFailure(formatTimeForMillis(0, "Mars/Olympus"))).toBe(true)
  })

  it("encodes a one-second mono PCM16 WAV with the original samples", () => {
    const pcm = new Uint8Array(AUDIO_SAMPLE_RATE * 2)
    const view = new DataView(pcm.buffer)
    view.setInt16(0, 16000, true)
    const wav = encodeWav(pcm)
    expect(wav.byteLength).toBe(44 + pcm.byteLength)
    const header = new DataView(wav.buffer)
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF")
    expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe("WAVE")
    expect(header.getUint32(24, true)).toBe(AUDIO_SAMPLE_RATE)
    expect(header.getUint16(22, true)).toBe(1)
    expect(header.getUint16(34, true)).toBe(16)
    const bytesPerSecond = header.getUint32(28, true)
    const dataBytes = header.getUint32(40, true)
    expect(dataBytes).toBe(pcm.byteLength)
    expect(dataBytes / bytesPerSecond).toBe(1)
    expect(wav.subarray(44)).toEqual(pcm)
  })
})
