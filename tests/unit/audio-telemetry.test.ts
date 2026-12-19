import { describe, expect, it } from "bun:test"
import { Option, String } from "effect"

import {
  initialSessionTelemetry,
  pcmBase64DurationSec,
  recordAudioDelta,
  recordClientAppend,
  recordFrameHandleMs,
  snapshotForReport,
  summarizeAudioTurn,
} from "../../src/realtime/telemetry.ts"
import {
  clearActivePlayback,
  initialPlaybackSchedule,
  schedulePlaybackChunk,
} from "../../ui/src/adapters/playback-schedule.ts"

describe("server audio telemetry", () => {
  it("computes 24 kHz PCM16 duration directly from base64 length", () => {
    // 19,200 PCM bytes = 0.40s -> 25,600 base64 chars with no padding
    const chunk400ms = String.repeat(25_600)("A")
    expect(pcmBase64DurationSec(chunk400ms)).toBeCloseTo(0.4, 6)
    expect(pcmBase64DurationSec("")).toBe(0)
  })

  it("summarizes upstream turns and compares server sent duration against browser receivedSec", () => {
    const chunk = String.repeat(25_600)("A")
    let state = initialSessionTelemetry()
    state = recordClientAppend(state)
    state = recordAudioDelta(state, "item-1", chunk, 1000)
    state = recordAudioDelta(state, "item-1", chunk, 1200)
    state = recordAudioDelta(state, "item-1", chunk, 1500)
    state = recordFrameHandleMs(state, 12)

    const summary = summarizeAudioTurn(state, "item-1")
    expect(Option.isSome(summary)).toBe(true)
    if (Option.isSome(summary)) {
      expect(summary.value.audioSec).toBe(1.2)
      expect(summary.value.deltas).toBe(3)
      expect(summary.value.wallSec).toBe(0.5)
      expect(summary.value.realtimeRatio).toBe(2.4)
      expect(summary.value.maxGapMs).toBe(300)
      expect(summary.value.maxHandleMs).toBe(12)
    }

    const report = snapshotForReport(state, 0.4)
    expect(report.serverSentSec).toBe(1.2)
    expect(report.serverInFlightSec).toBe(0.8)
    expect(report.serverDeltas).toBe(3)
    expect(report.clientAppends).toBe(1)

    state = recordAudioDelta(state, "item-2", chunk, 9000)
    expect(summarizeAudioTurn(state, "item-1")).toEqual(Option.none())
    expect(Option.getOrThrow(summarizeAudioTurn(state, "item-2"))).toMatchObject({
      audioSec: 0.4, deltas: 1, wallSec: 0, maxGapMs: 0, realtimeRatio: 0,
    })
    expect(snapshotForReport(state, 1.2)).toMatchObject({ serverSentSec: 1.6, serverMaxGapMs: 300 })
  })
})

describe("browser playback scheduling", () => {
  it("queues contiguous chunks without underruns and tracks transit jitter", () => {
    let state = initialPlaybackSchedule()
    const first = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 10,
      wallNowMs: 1050,
      sentAtMs: 1000,
    })
    state = first.state
    expect(first.startAt).toBeCloseTo(10.15, 4)
    expect(state.underruns).toBe(0)
    expect(state.maxTransitJitterMs).toBe(0)

    const second = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 10.2,
      wallNowMs: 1290,
      sentAtMs: 1200,
    })
    state = second.state
    expect(second.startAt).toBeCloseTo(10.55, 4)
    expect(state.underruns).toBe(0)
    expect(state.maxChunkGapMs).toBe(240)
    expect(state.maxTransitJitterMs).toBe(40)
  })

  it("grows the prebuffer adaptively on mid-reply underruns up to the cap", () => {
    let state = initialPlaybackSchedule()
    state = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 1,
      wallNowMs: 1000,
    }).state

    // First underrun: prebuffer doubles 0.15 -> 0.30
    const u1 = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 2,
      wallNowMs: 2000,
    })
    state = u1.state
    expect(state.underruns).toBe(1)
    expect(state.prebufferSec).toBe(0.3)
    expect(u1.startAt).toBeCloseTo(2.3, 4)

    // Second underrun: 0.30 -> 0.60
    const u2 = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 4,
      wallNowMs: 4000,
    })
    state = u2.state
    expect(state.underruns).toBe(2)
    expect(state.prebufferSec).toBe(0.6)

    // Third underrun: capped at 0.80
    const u3 = schedulePlaybackChunk(state, {
      itemId: "item-1",
      durationSec: 0.4,
      contextNowSec: 6,
      wallNowMs: 6000,
    })
    state = u3.state
    expect(state.underruns).toBe(3)
    expect(state.prebufferSec).toBe(0.8)

    // Stopping clears active playback while keeping session metrics and learned prebuffer
    const cleared = clearActivePlayback(state)
    expect(cleared.nextStartTime).toBe(0)
    expect(Option.isNone(cleared.currentItemId)).toBe(true)
    expect(cleared.underruns).toBe(3)
    expect(cleared.prebufferSec).toBe(0.8)
  })
})
