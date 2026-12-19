import { Number, Option, String } from "effect"

import { AUDIO_SAMPLE_RATE } from "#shared"

const BYTES_PER_SECOND = AUDIO_SAMPLE_RATE * 2

interface AudioTurn {
  readonly itemId: string
  readonly deltas: number
  readonly audioSec: number
  readonly firstAtMs: number
  readonly lastAtMs: number
  readonly maxGapMs: number
}

export interface SessionTelemetry {
  readonly audioDeltasIn: number
  readonly audioSentSec: number
  readonly maxUpstreamGapMs: number
  readonly maxFrameHandleMs: number
  readonly clientAppendsIn: number
  readonly turn: Option.Option<AudioTurn>
}

interface AudioTurnSummary {
  readonly itemId: string
  readonly audioSec: number
  readonly deltas: number
  readonly wallSec: number
  readonly realtimeRatio: number
  readonly maxGapMs: number
  readonly maxHandleMs: number
}

interface ServerReportSnapshot {
  readonly serverSentSec: number
  readonly serverInFlightSec: number
  readonly serverDeltas: number
  readonly serverMaxGapMs: number
  readonly serverMaxHandleMs: number
  readonly clientAppends: number
}

export const initialSessionTelemetry = (): SessionTelemetry => ({
  audioDeltasIn: 0,
  audioSentSec: 0,
  maxUpstreamGapMs: 0,
  maxFrameHandleMs: 0,
  clientAppendsIn: 0,
  turn: Option.none(),
})

const base64PaddingBytes = (base64: string): number => {
  if (String.endsWith("==")(base64)) return 2
  if (String.endsWith("=")(base64)) return 1
  return 0
}

// Computes 24 kHz PCM16 duration directly from the base64 length without decoding the chunk.
export const pcmBase64DurationSec = (base64: string): number => {
  if (base64.length === 0) return 0
  const bytes = Number.max(0, Math.floor((base64.length * 3) / 4) - base64PaddingBytes(base64))
  return bytes / BYTES_PER_SECOND
}

export const recordAudioDelta = (
  state: SessionTelemetry,
  itemId: string,
  base64Delta: string,
  nowMs: number,
): SessionTelemetry => {
  const durationSec = pcmBase64DurationSec(base64Delta)
  const previous = Option.getOrUndefined(state.turn)
  let turn: AudioTurn
  if (previous?.itemId !== itemId) {
    turn = { itemId, deltas: 1, audioSec: durationSec, firstAtMs: nowMs, lastAtMs: nowMs, maxGapMs: 0 }
  } else {
    turn = {
      ...previous,
      deltas: previous.deltas + 1,
      audioSec: previous.audioSec + durationSec,
      lastAtMs: nowMs,
      maxGapMs: Number.max(previous.maxGapMs, Math.round(nowMs - previous.lastAtMs)),
    }
  }
  return {
    ...state,
    audioDeltasIn: state.audioDeltasIn + 1,
    audioSentSec: state.audioSentSec + durationSec,
    maxUpstreamGapMs: Number.max(state.maxUpstreamGapMs, turn.maxGapMs),
    turn: Option.some(turn),
  }
}

export const recordFrameHandleMs = (state: SessionTelemetry, elapsedMs: number): SessionTelemetry => {
  const rounded = Number.max(0, Math.round(elapsedMs))
  if (rounded <= state.maxFrameHandleMs) return state
  return { ...state, maxFrameHandleMs: rounded }
}

export const recordClientAppend = (state: SessionTelemetry): SessionTelemetry => ({
  ...state,
  clientAppendsIn: state.clientAppendsIn + 1,
})

const ratioFor = (audioSec: number, wallSec: number): number => {
  if (wallSec <= 0) return 0
  return audioSec / wallSec
}

export const summarizeAudioTurn = (
  state: SessionTelemetry,
  itemId: string,
): Option.Option<AudioTurnSummary> => {
  if (Option.isNone(state.turn) || state.turn.value.itemId !== itemId) return Option.none()
  const turn = state.turn.value
  const wallSec = Number.max(0, turn.lastAtMs - turn.firstAtMs) / 1000
  return Option.some({
    itemId,
    audioSec: Number.round(turn.audioSec, 2),
    deltas: turn.deltas,
    wallSec: Number.round(wallSec, 2),
    realtimeRatio: Number.round(ratioFor(turn.audioSec, wallSec), 2),
    maxGapMs: turn.maxGapMs,
    maxHandleMs: state.maxFrameHandleMs,
  })
}

export const snapshotForReport = (
  state: SessionTelemetry,
  browserReceivedSec: number,
): ServerReportSnapshot => ({
  serverSentSec: Number.round(state.audioSentSec, 2),
  serverInFlightSec: Number.round(state.audioSentSec - browserReceivedSec, 2),
  serverDeltas: state.audioDeltasIn,
  serverMaxGapMs: state.maxUpstreamGapMs,
  serverMaxHandleMs: state.maxFrameHandleMs,
  clientAppends: state.clientAppendsIn,
})
