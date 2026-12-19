import { Context, Effect, Layer, Option, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from "#shared"
import { MicrophoneError } from "../errors.ts"

const targetArgs = (mic: Option.Option<string>): ReadonlyArray<string> =>
  Option.match(mic, {
    onNone: () => [],
    onSome: (node) => ["--target", node],
  })

const pwRecordCommand = (mic: Option.Option<string>) =>
  ChildProcess.make(
    "pw-record",
    [
      "--raw",
      "--format",
      "s16",
      "--channels",
      globalThis.String(AUDIO_CHANNELS),
      "--rate",
      globalThis.String(AUDIO_SAMPLE_RATE),
      ...targetArgs(mic),
      "-",
    ],
    {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    },
  )

export interface MicrophoneShape {
  readonly chunks: (mic: Option.Option<string>) => Stream.Stream<Uint8Array, MicrophoneError>
}

export class Microphone extends Context.Service<Microphone, MicrophoneShape>()(
  "realtime/audio/microphone",
) {
  static readonly layer: Layer.Layer<Microphone, never, ChildProcessSpawner.ChildProcessSpawner> =
    Layer.effect(
      Microphone,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const failed = (message: string) => new MicrophoneError({ message })

        const chunks: MicrophoneShape["chunks"] = (mic) =>
          Stream.unwrap(
            spawner.spawn(pwRecordCommand(mic)).pipe(
              Effect.mapBoth({
                onFailure: (cause) => failed(`Could not start pw-record: ${cause.message}`),
                onSuccess: (handle) =>
                  handle.stdout.pipe(
                    Stream.mapError((cause) =>
                      failed(`Could not read pw-record: ${cause.message}`),
                    ),
                    Stream.concat(
                      Stream.fail(failed("Microphone stopped unexpectedly (pw-record exited)")),
                    ),
                  ),
              }),
            ),
          )

        return Microphone.of({ chunks })
      }),
    )
}
