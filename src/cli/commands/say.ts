import { Console, Effect, FileSystem, Option, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"

import { RealtimeClient } from "#shared"
import { Speaker, type SpeakerSession, concatenatePcm, decodeBase64, encodeWav } from "../../audio/index.ts"
import { voiceFlags, voiceSettings } from "../voice.ts"

const openSpeakerIfNeeded = (
  speaker: Speaker["Service"],
  out: Option.Option<string>,
): Effect.Effect<Option.Option<SpeakerSession>, never, import("effect").Scope.Scope> => {
  if (Option.isSome(out)) return Effect.succeedNone
  return speaker.open.pipe(Effect.asSome)
}

export const sayCommand = Command.make(
  "say",
  {
    text: Argument.String("text").pipe(Argument.withDescription("Message to send to the model")),
    ...voiceFlags,
    out: Flag.String("out").pipe(
      Flag.optional,
      Flag.withDescription("Save the spoken reply as a 24 kHz WAV file"),
    ),
  },
  ({ text, model, out, voice }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const fs = yield* FileSystem.FileSystem
      const speaker = yield* Speaker
      const settings = voiceSettings(model, voice, "Be concise.")

      const session = yield* client.openSession
      const player = yield* openSpeakerIfNeeded(speaker, out)
      const chunks: Array<Uint8Array> = []
      let transcript = ""
      let done = false

      yield* session.send({ type: "session.start", settings })

      yield* session.events.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type === "session.started") {
              yield* session.send({ type: "text.send", text })
              return
            }
            if (event.type === "audio.delta") {
              const pcm = decodeBase64(event.delta)
              if (Option.isSome(player)) {
                yield* player.value.write(pcm).pipe(Effect.ignore)
              } else {
                chunks.push(pcm)
              }
              return
            }
            if (event.type === "transcript.item" && event.item.role === "assistant") {
              transcript = event.item.text
              return
            }
            if (event.type === "error") {
              yield* Console.error(`Error: ${event.error.message}`)
              if (event.error.fatal) {
                yield* session.send({ type: "session.stop" }).pipe(Effect.ignore)
                yield* session.close
              }
              return
            }
            if (event.type === "usage.updated") {
              if (!done) {
                done = true
                yield* session.send({ type: "session.stop" }).pipe(Effect.ignore)
              }
              return
            }
            if (event.type === "session.closed") {
              yield* session.close
            }
          }),
        ),
      )

      if (Option.isSome(out)) {
        const wavBytes = encodeWav(concatenatePcm(chunks))
        yield* fs.writeFile(out.value, wavBytes)
        yield* Console.error(`Saved ${wavBytes.byteLength} bytes to ${out.value}`)
      }
      if (transcript !== "") {
        yield* Console.log(transcript)
      }
    }).pipe(Effect.scoped),
).pipe(Command.withDescription("Send one text turn and play or save the spoken reply"))
