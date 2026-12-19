import { Number, Option, String } from "effect"

import { AUDIO_SAMPLE_RATE } from "#shared"

const BYTES_PER_SECOND = AUDIO_SAMPLE_RATE * 2

export interface SessionTelemetry {
  readonly audioDeltasIn: number
  readonly audioSentSec: number
  readonly audioBytesSent: number
  readonly maxUpstreamGapMs: number
  readonly maxFrameHandleMs: number
  readonly clientAppendsIn: number
  readonly turnItemId: Option.Option<string>
  readonly turnDeltas: number
  readonly turnAudioSec: number
  readonly turnFirstAtMs: Option.Option<number>
  readonly turnLastAtMs: Option.Option<number>
  readonly turnMaxGapMs: number
}

export interface AudioTurnSummary {
  readonly itemId: string
  readonly audioSec: number
  readonly deltas: number
  readonly wallSec: number
  readonly realtimeRatio: number
  readonly maxGapMs: number
  readonly maxHandleMs: number
}

export interface ServerReportSnapshot {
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
  audioBytesSent: 0,
  maxUpstreamGapMs: 0,
  maxFrameHandleMs: 0,
  clientAppendsIn: 0,
  turnItemId: Option.none(),
  turnDeltas: 0,
  turnAudioSec: 0,
  turnFirstAtMs: Option.none(),
  turnLastAtMs: Option.none(),
  turnMaxGapMs: 0,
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

const gapFromPrevious = (sameTurn: boolean, lastAtMs: Option.Option<number>, nowMs: number): number => {
  if (!sameTurn) return 0
  return Option.match(lastAtMs, {
    onNone: () => 0,
    onSome: (previous) => Number.max(0, Math.round(nowMs - previous)),
  })
}

export const recordAudioDelta = (
  state: SessionTelemetry,
  itemId: string,
  base64Delta: string,
  nowMs: number,
): SessionTelemetry => {
  const durationSec = pcmBase64DurationSec(base64Delta)
  const sameTurn = Option.contains(state.turnItemId, itemId)
  const gapMs = gapFromPrevious(sameTurn, state.turnLastAtMs, nowMs)
  if (sameTurn) {
    return {
      ...state,
      audioDeltasIn: state.audioDeltasIn + 1,
      audioSentSec: state.audioSentSec + durationSec,
      audioBytesSent: state.audioBytesSent + base64Delta.length,
      maxUpstreamGapMs: Number.max(state.maxUpstreamGapMs, gapMs),
      turnDeltas: state.turnDeltas + 1,
      turnAudioSec: state.turnAudioSec + durationSec,
      turnLastAtMs: Option.some(nowMs),
      turnMaxGapMs: Number.max(state.turnMaxGapMs, gapMs),
    }
  }
  return {
    ...state,
    audioDeltasIn: state.audioDeltasIn + 1,
    audioSentSec: state.audioSentSec + durationSec,
    audioBytesSent: state.audioBytesSent + base64Delta.length,
    turnItemId: Option.some(itemId),
    turnDeltas: 1,
    turnAudioSec: durationSec,
    turnFirstAtMs: Option.some(nowMs),
    turnLastAtMs: Option.some(nowMs),
    turnMaxGapMs: 0,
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
  if (!Option.contains(state.turnItemId, itemId) || state.turnDeltas === 0) return Option.none()
  const wallMs = Option.match(state.turnFirstAtMs, {
    onNone: () => 0,
    onSome: (first) =>
      Option.match(state.turnLastAtMs, {
        onNone: () => 0,
        onSome: (last) => Number.max(0, last - first),
      }),
  })
  const wallSec = wallMs / 1000
  return Option.some({
    itemId,
    audioSec: Number.round(state.turnAudioSec, 2),
    deltas: state.turnDeltas,
    wallSec: Number.round(wallSec, 2),
    realtimeRatio: Number.round(ratioFor(state.turnAudioSec, wallSec), 2),
    maxGapMs: state.turnMaxGapMs,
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
