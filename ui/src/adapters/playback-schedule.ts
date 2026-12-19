import { Number, Option } from "effect"

import {
  MAX_PLAYBACK_PREBUFFER_SEC,
  MIN_SCHEDULE_LEAD_SEC,
  PLAYBACK_PREBUFFER_SEC,
} from "../constants.ts"

export interface PlaybackScheduleState {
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

export interface ScheduleChunkInput {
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

const nextPrebufferSec = (current: number, underran: boolean): number => {
  if (!underran) return current
  return Number.min(MAX_PLAYBACK_PREBUFFER_SEC, Number.round(current * 2, 3))
}

const nextStartAt = (
  runningDry: boolean,
  contextNowSec: number,
  prebufferSec: number,
  nextStartTime: number,
): number => {
  if (runningDry) return contextNowSec + prebufferSec
  return nextStartTime
}

const nextItemStartTime = (sameItem: boolean, current: number, startAt: number): number => {
  if (sameItem) return current
  return startAt
}

const chunkGapFrom = (
  sameItem: boolean,
  lastChunkAtMs: Option.Option<number>,
  wallNowMs: number,
): number => {
  if (!sameItem) return 0
  return Option.match(lastChunkAtMs, {
    onNone: () => 0,
    onSome: (previous) => Number.max(0, Math.round(wallNowMs - previous)),
  })
}

const nextUnderrunCount = (current: number, underran: boolean): number => {
  if (underran) return current + 1
  return current
}

const nextTransitMetrics = (
  state: PlaybackScheduleState,
  wallNowMs: number,
  sentAtMs?: number,
): {
  readonly minTransitOffsetMs: Option.Option<number>
  readonly maxTransitJitterMs: number
} => {
  if (sentAtMs === undefined) {
    return {
      minTransitOffsetMs: state.minTransitOffsetMs,
      maxTransitJitterMs: state.maxTransitJitterMs,
    }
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
  const prebufferSec = nextPrebufferSec(state.prebufferSec, underran)
  const startAt = nextStartAt(runningDry, input.contextNowSec, prebufferSec, state.nextStartTime)
  const currentItemStartTime = nextItemStartTime(sameItem, state.currentItemStartTime, startAt)
  const chunkGapMs = chunkGapFrom(sameItem, state.lastChunkAtMs, input.wallNowMs)
  const transit = nextTransitMetrics(state, input.wallNowMs, input.sentAtMs)

  return {
    startAt,
    state: {
      nextStartTime: startAt + input.durationSec,
      currentItemId: Option.some(input.itemId),
      currentItemStartTime,
      prebufferSec,
      chunks: state.chunks + 1,
      underruns: nextUnderrunCount(state.underruns, underran),
      lastChunkAtMs: Option.some(input.wallNowMs),
      maxChunkGapMs: Number.max(state.maxChunkGapMs, chunkGapMs),
      minTransitOffsetMs: transit.minTransitOffsetMs,
      maxTransitJitterMs: transit.maxTransitJitterMs,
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
