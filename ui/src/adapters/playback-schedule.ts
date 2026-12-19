import { Number, Option } from "effect"

import {
  MAX_PLAYBACK_PREBUFFER_SEC,
  MIN_SCHEDULE_LEAD_SEC,
  PLAYBACK_PREBUFFER_SEC,
} from "../constants.ts"

interface PlaybackScheduleState {
  readonly nextStartTime: number
  readonly currentItemId: Option.Option<string>
  readonly currentItemStartTime: number
  readonly prebufferSec: number
  readonly chunks: number
  readonly underruns: number
  readonly lastChunkAtMs: Option.Option<number>
  readonly maxChunkGapMs: number
  readonly minTransitOffsetMs: Option.Option<number>
  readonly maxTransitJitterMs: number
}

interface ScheduleChunkInput {
  readonly itemId: string
  readonly durationSec: number
  readonly contextNowSec: number
  readonly wallNowMs: number
  readonly sentAtMs?: number
}

export const initialPlaybackSchedule = (): PlaybackScheduleState => ({
  nextStartTime: 0,
  currentItemId: Option.none(),
  currentItemStartTime: 0,
  prebufferSec: PLAYBACK_PREBUFFER_SEC,
  chunks: 0,
  underruns: 0,
  lastChunkAtMs: Option.none(),
  maxChunkGapMs: 0,
  minTransitOffsetMs: Option.none(),
  maxTransitJitterMs: 0,
})

const nextTransitMetrics = (
  state: PlaybackScheduleState,
  wallNowMs: number,
  sentAtMs?: number,
): Pick<PlaybackScheduleState, "minTransitOffsetMs" | "maxTransitJitterMs"> => {
  if (sentAtMs === undefined) {
    return { minTransitOffsetMs: state.minTransitOffsetMs, maxTransitJitterMs: state.maxTransitJitterMs }
  }
  const offset = wallNowMs - sentAtMs
  const minOffset = Option.match(state.minTransitOffsetMs, {
    onNone: () => offset,
    onSome: (previous) => Number.min(previous, offset),
  })
  const jitter = Number.max(0, Math.round(offset - minOffset))
  return {
    minTransitOffsetMs: Option.some(minOffset),
    maxTransitJitterMs: Number.max(state.maxTransitJitterMs, jitter),
  }
}

export const schedulePlaybackChunk = (
  state: PlaybackScheduleState,
  input: ScheduleChunkInput,
): { readonly startAt: number; readonly state: PlaybackScheduleState } => {
  const sameItem = Option.contains(state.currentItemId, input.itemId)
  const runningDry = state.nextStartTime <= input.contextNowSec + MIN_SCHEDULE_LEAD_SEC
  const underran = sameItem && state.nextStartTime > 0 && runningDry
  let prebufferSec = state.prebufferSec
  let underruns = state.underruns
  if (underran) {
    prebufferSec = Number.min(MAX_PLAYBACK_PREBUFFER_SEC, Number.round(prebufferSec * 2, 3))
    underruns += 1
  }

  let startAt = state.nextStartTime
  if (runningDry) startAt = input.contextNowSec + prebufferSec
  let currentItemStartTime = startAt
  let maxChunkGapMs = state.maxChunkGapMs
  if (sameItem) {
    currentItemStartTime = state.currentItemStartTime
    if (Option.isSome(state.lastChunkAtMs)) {
      maxChunkGapMs = Number.max(maxChunkGapMs, Math.round(input.wallNowMs - state.lastChunkAtMs.value))
    }
  }

  return {
    startAt,
    state: {
      nextStartTime: startAt + input.durationSec,
      currentItemId: Option.some(input.itemId),
      currentItemStartTime,
      prebufferSec,
      chunks: state.chunks + 1,
      underruns,
      lastChunkAtMs: Option.some(input.wallNowMs),
      maxChunkGapMs,
      ...nextTransitMetrics(state, input.wallNowMs, input.sentAtMs),
    },
  }
}

export const clearActivePlayback = (state: PlaybackScheduleState): PlaybackScheduleState => ({
  ...state,
  nextStartTime: 0,
  currentItemId: Option.none(),
  currentItemStartTime: 0,
  lastChunkAtMs: Option.none(),
})
