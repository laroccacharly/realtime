import { Context, Effect, Exit, Layer, Option, Queue, Ref, Scope, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from "#shared"
import { SpeakerError } from "../errors.ts"

const pwPlayCommand = () =>
  ChildProcess.make(
    "pw-play",
    [
      "--raw",
      "--format",
      "s16",
      "--channels",
      globalThis.String(AUDIO_CHANNELS),
      "--rate",
      globalThis.String(AUDIO_SAMPLE_RATE),
      "-",
    ],
    {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "ignore",
    },
  )

export interface SpeakerSession {
  readonly write: (pcm: Uint8Array) => Effect.Effect<void, SpeakerError>
  readonly interrupt: Effect.Effect<void>
}

export interface SpeakerShape {
  readonly open: Effect.Effect<SpeakerSession, never, Scope.Scope>
}

interface ActivePlayer {
  readonly scope: Scope.Closeable
  readonly queue: Queue.Queue<Uint8Array>
}

export class Speaker extends Context.Service<Speaker, SpeakerShape>()("realtime/audio/speaker") {
  static readonly layer: Layer.Layer<Speaker, never, ChildProcessSpawner.ChildProcessSpawner> =
    Layer.effect(
      Speaker,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

        const open: SpeakerShape["open"] = Effect.gen(function* () {
          const outerScope = yield* Scope.Scope
          const activeRef = yield* Ref.make<Option.Option<ActivePlayer>>(Option.none())

          const stopCurrent = Effect.gen(function* () {
            const current = yield* Ref.getAndSet(activeRef, Option.none())
            if (Option.isNone(current)) return
            yield* Scope.close(current.value.scope, Exit.void)
          })

          yield* Scope.addFinalizer(outerScope, stopCurrent)

          const ensurePlayer = Effect.gen(function* () {
            const existing = yield* Ref.get(activeRef)
            if (Option.isSome(existing)) return existing.value

            const playerScope = yield* Scope.make()
            const handle = yield* spawner.spawn(pwPlayCommand()).pipe(
              Scope.provide(playerScope),
              Effect.mapError(
                (cause) =>
                  new SpeakerError({ message: `Could not start pw-play: ${cause.message}` }),
              ),
            )
            const queue = yield* Queue.unbounded<Uint8Array>()
            yield* Stream.fromQueue(queue).pipe(
              Stream.run(handle.stdin),
              Effect.ignore,
              Effect.forkIn(playerScope),
            )
            const player: ActivePlayer = { scope: playerScope, queue }
            yield* Ref.set(activeRef, Option.some(player))
            return player
          })

          const write = Effect.fn("Speaker.write")(function* (
            pcm: Uint8Array,
          ): Effect.fn.Return<void, SpeakerError> {
            if (pcm.byteLength === 0) return
            const player = yield* ensurePlayer
            yield* Queue.offer(player.queue, pcm).pipe(Effect.asVoid)
          })

          return { write, interrupt: stopCurrent }
        })

        return Speaker.of({ open })
      }),
    )
}
