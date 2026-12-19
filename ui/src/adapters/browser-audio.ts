import { Clock, Context, Effect, Layer, Number, Option, Queue, Scope, Stream } from "effect"

import {
  MAX_RECORDED_CONTEXT_STATES,
  TARGET_SAMPLE_RATE,
  WORKLET_URL,
} from "../constants.ts"
import { createDecoder, type OpusDecoderHandle } from "libopus-wasm"
import { OPUS_FRAME_SAMPLES, OPUS_PACKET_BYTES, OPUS_RATE, type PlaybackReport, type ServerMessage } from "#shared"
import { BrowserAudioError } from "../errors.ts"
import {
  clearActivePlayback,
  initialPlaybackSchedule,
  schedulePlaybackChunk,
} from "./playback-schedule.ts"

export interface MicChunk {
  readonly base64: string
  readonly level: number
}

export interface PlaybackPosition {
  readonly itemId: string
  readonly audioEndMs: number
}

export interface BrowserAudioShape {
  // Creates and resumes the audio context; call it from a user action, before any audio arrives.
  readonly warmUp: Effect.Effect<void>
  readonly resetStats: Effect.Effect<void>
  readonly report: (reason: string) => Effect.Effect<PlaybackReport>
  readonly micChunks: Stream.Stream<MicChunk, BrowserAudioError>
  readonly supportsOpus: boolean
  readonly enqueueAudio: (message: Extract<ServerMessage, { type: "audio.delta" }>) => Effect.Effect<void>
  readonly stopPlayback: Effect.Effect<Option.Option<PlaybackPosition>>
}

const uint8ToBase64 = (bytes: Uint8Array): string => {
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += globalThis.String.fromCharCode(...slice)
  }
  return btoa(binary)
}

const base64ToInt16 = (base64: string): Int16Array => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    // Runs per byte of audio; an Option per byte made decoding about 9x slower.
    // @effect-diagnostics-next-line preferEffectString:off
    bytes[i] = binary.charCodeAt(i)
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2))
}

export const decodeOpus = (decoder: OpusDecoderHandle, delta: string, opus: { skip: number; samples: number }) => {
  const packets = Uint8Array.fromBase64(delta)
  const pcm = new Int16Array(packets.length / OPUS_PACKET_BYTES * OPUS_FRAME_SAMPLES)
  if (opus.skip > 0) decoder.reset()
  for (let i = 0; i < packets.length; i += OPUS_PACKET_BYTES) {
    const frame = decoder.decode(packets.subarray(i, i + OPUS_PACKET_BYTES))
    pcm.set(frame, i / OPUS_PACKET_BYTES * OPUS_FRAME_SAMPLES)
  }
  return pcm.subarray(opus.skip, opus.skip + opus.samples)
}

const formatAudioCause = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message
  return `Microphone unavailable: ${globalThis.String(cause)}`
}

// Safari also parks a context as "interrupted", e.g. after a call or a device change.
const resumeIfSuspended = (context: AudioContext): Promise<void> => {
  if (context.state === "running" || context.state === "closed") return Promise.resolve()
  return context.resume()
}

// One context at the device's own rate, shared by the mic and the speaker: a second context, or one
// at the model's 24 kHz, makes the browser open another output stream and resample it, which stutters
// on some systems. Buffers keep their 24 kHz rate and the context resamples them.
const makeSharedContext = () => {
  let contextOption: Option.Option<AudioContext> = Option.none()
  let workletLoaded: Option.Option<Promise<void>> = Option.none()
  const states: Array<string> = []

  const recordState = (context: AudioContext) => {
    states.push(`${context.state}@${context.currentTime.toFixed(2)}`)
    if (states.length > MAX_RECORDED_CONTEXT_STATES) states.shift()
  }

  const get = (): AudioContext => {
    if (Option.isSome(contextOption) && contextOption.value.state !== "closed") {
      return contextOption.value
    }
    const created = new AudioContext({ latencyHint: "interactive" })
    created.onstatechange = () => recordState(created)
    recordState(created)
    contextOption = Option.some(created)
    workletLoaded = Option.none()
    return created
  }

  // Browsers let a context start only inside a user gesture, and Safari does not count work
  // that runs after an await. So every click or key press resumes it, synchronously.
  const unlockOnGesture = () => {
    const unlock = () => {
      void resumeIfSuspended(get()).catch(() => {})
    }
    for (const type of ["pointerdown", "keydown", "touchend"]) {
      document.addEventListener(type, unlock, { capture: true, passive: true })
    }
  }

  // Called from user actions, so the browser lets a suspended context start.
  const resume = (): Promise<AudioContext> => {
    const context = get()
    return resumeIfSuspended(context).then(() => context)
  }

  const withWorklet = (): Promise<AudioContext> =>
    resume().then((context) => {
      const loading = Option.getOrElse(workletLoaded, () =>
        context.audioWorklet.addModule(WORKLET_URL),
      )
      workletLoaded = Option.some(loading)
      return loading.then(() => context)
    })

  return { get, resume, withWorklet, unlockOnGesture, states: (): ReadonlyArray<string> => states }
}

type SharedContext = ReturnType<typeof makeSharedContext>

const openMicStream = (
  shared: SharedContext,
  onChunk: (chunk: MicChunk) => void,
): Promise<() => Promise<void>> =>
  navigator.mediaDevices
    .getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
    .then((stream) =>
      shared.withWorklet().then((context) => {
          const source = context.createMediaStreamSource(stream)
          const worklet = new AudioWorkletNode(context, "pcm-24k-processor")
          const mute = context.createGain()
          mute.gain.value = 0

          worklet.port.onmessage = (
            event: MessageEvent<{ readonly pcm: ArrayBuffer; readonly level: number }>,
          ) => {
            const { pcm, level } = event.data
            onChunk({ base64: uint8ToBase64(new Uint8Array(pcm)), level })
          }

          source.connect(worklet)
          worklet.connect(mute)
          mute.connect(context.destination)

          return () => {
            worklet.port.onmessage = () => {}
            worklet.disconnect()
            source.disconnect()
            mute.disconnect()
            for (const track of stream.getTracks()) {
              track.stop()
            }
            return Promise.resolve()
          }
      }),
    )

const makeMicStream = (shared: SharedContext): Stream.Stream<MicChunk, BrowserAudioError> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const scope = yield* Scope.Scope
      const queue = yield* Queue.unbounded<MicChunk>()
      const stop = yield* Effect.tryPromise({
        try: () =>
          openMicStream(shared, (chunk) => {
            Queue.offerUnsafe(queue, chunk)
          }),
        catch: (cause) => new BrowserAudioError({ message: formatAudioCause(cause) }),
      })
      yield* Scope.addFinalizer(scope, Effect.promise(() => stop()).pipe(Effect.ignore))
      return Stream.fromQueue(queue)
    }),
  )

const makePlayer = (shared: SharedContext) => {
  let schedule = initialPlaybackSchedule()
  const activeSources = new Set<AudioBufferSourceNode>()
  const stats = { receivedSec: 0, playedSec: 0, stoppedSec: 0, stops: 0 }

  const enqueue = (itemId: string, samples: Int16Array, wallNowMs: number, sentAtMs?: number): void => {
    if (samples.length === 0) return

    const context = shared.get()
    void resumeIfSuspended(context)
    const buffer = context.createBuffer(1, samples.length, TARGET_SAMPLE_RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) {
      channel[i] = (samples[i] ?? 0) / 32768
    }

    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)

    const scheduled = schedulePlaybackChunk(schedule, {
      itemId,
      durationSec: buffer.duration,
      contextNowSec: context.currentTime,
      wallNowMs,
      sentAtMs,
    })
    schedule = scheduled.state

    stats.receivedSec += buffer.duration
    source.onended = () => {
      // A source stop() ended is already gone from the set and counted as stopped.
      if (activeSources.delete(source)) stats.playedSec += buffer.duration
    }
    activeSources.add(source)
    source.start(scheduled.startAt)
  }

  // Only a reply still playing is cut short; one that played out needs no truncation.
  const playbackPosition = (): Option.Option<PlaybackPosition> => {
    if (activeSources.size === 0) return Option.none()
    const heardUntil = Number.min(shared.get().currentTime, schedule.nextStartTime)
    const audioEndMs = Number.max(0, Math.floor((heardUntil - schedule.currentItemStartTime) * 1000))
    return Option.map(schedule.currentItemId, (itemId) => ({ itemId, audioEndMs }))
  }

  const queuedSec = (): number => Number.max(0, schedule.nextStartTime - shared.get().currentTime)

  const stop = (): Option.Option<PlaybackPosition> => {
    const position = playbackPosition()
    if (activeSources.size > 0) {
      stats.stops += 1
      stats.stoppedSec += queuedSec()
    }
    const stopping = [...activeSources]
    activeSources.clear()

    for (const source of stopping) {
      try {
        source.stop()
        source.disconnect()
      } catch {
        // Ignore already-stopped nodes.
      }
    }
    schedule = clearActivePlayback(schedule)

    return position
  }

  const resetStats = (): void => {
    schedule = initialPlaybackSchedule()
    stats.receivedSec = 0
    stats.playedSec = 0
    stats.stoppedSec = 0
    stats.stops = 0
  }

  const report = (reason: string): PlaybackReport => {
    const context = shared.get()
    return {
      reason,
      userAgent: navigator.userAgent,
      contextState: context.state,
      contextStates: shared.states(),
      sampleRate: context.sampleRate,
      baseLatencyMs: Math.round(context.baseLatency * 1000),
      outputLatencyMs: Math.round(context.outputLatency * 1000),
      contextTimeSec: Number.round(context.currentTime, 2),
      receivedSec: Number.round(stats.receivedSec, 2),
      playedSec: Number.round(stats.playedSec, 2),
      queuedSec: Number.round(queuedSec(), 2),
      stoppedSec: Number.round(stats.stoppedSec, 2),
      stops: stats.stops,
      chunks: schedule.chunks,
      underruns: schedule.underruns,
      prebufferMs: Math.round(schedule.prebufferSec * 1000),
      maxChunkGapMs: schedule.maxChunkGapMs,
      maxTransitJitterMs: schedule.maxTransitJitterMs,
    }
  }

  return { enqueue, stop, resetStats, report }
}

export class BrowserAudio extends Context.Service<BrowserAudio, BrowserAudioShape>()(
  "realtime/ui/src/adapters/browser-audio/BrowserAudio",
) {
  static readonly layer: Layer.Layer<BrowserAudio> = Layer.effect(BrowserAudio, Effect.gen(function* () {
    const decoder = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => createDecoder({ sampleRate: OPUS_RATE, channels: 1 }),
        catch: (cause) => new BrowserAudioError({ message: formatAudioCause(cause) }),
      }),
      (handle) => Effect.sync(() => handle.free()),
    ).pipe(Effect.option)
    const shared = makeSharedContext()
    shared.unlockOnGesture()
    const player = makePlayer(shared)
    let opusChunks = 0
    return BrowserAudio.of({
      report: (reason) => Effect.sync(() => ({ ...player.report(reason), opusChunks })),
      resetStats: Effect.sync(() => {
        opusChunks = 0
        player.resetStats()
      }),
      // A context the browser keeps suspended resumes on the next enqueue instead.
      warmUp: Effect.tryPromise({
        try: () => shared.resume(),
        catch: (cause) => new BrowserAudioError({ message: formatAudioCause(cause) }),
      }).pipe(Effect.ignore),
      micChunks: makeMicStream(shared),
      supportsOpus: Option.isSome(decoder) && typeof Uint8Array.fromBase64 === "function",
      enqueueAudio: ({ itemId, delta, opus, sentAtMs }) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((wallNowMs) =>
            Effect.sync(() => {
              if (opus !== undefined && Option.isSome(decoder)) {
                player.enqueue(itemId, decodeOpus(decoder.value, delta, opus), wallNowMs, sentAtMs)
                opusChunks += 1
                return
              }
              player.enqueue(itemId, base64ToInt16(delta), wallNowMs, sentAtMs)
            }),
          ),
        ),
      stopPlayback: Effect.sync(() => player.stop()),
    })
  }))
}
