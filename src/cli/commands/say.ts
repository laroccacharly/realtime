import { Console, Effect, FileSystem, Option, Ref, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"

import {
  DEFAULT_MODEL,
  DEFAULT_TEMPERATURE,
  DEFAULT_VOICE,
  RealtimeClient,
  type SessionSettings,
} from "#shared"
import { Speaker, type SpeakerSession, concatenatePcm, decodeBase64, encodeWav } from "../../audio/index.ts"
import { capabilitiesFor, sanitizeSettings } from "../../realtime/index.ts"

const fallbackVoiceOf = (defaultVoice: string): string => {
  if (defaultVoice === "") return DEFAULT_VOICE
  return defaultVoice
}

const buildSaySettings = (model: string, voice: Option.Option<string>): SessionSettings => {
  const capabilities = capabilitiesFor(model)
  const fallbackVoice = fallbackVoiceOf(capabilities.defaultVoice)
  return sanitizeSettings(
    {
      model,
      instructions: "Be concise.",
      voice: Option.getOrElse(voice, () => fallbackVoice),
      outputModality: "audio",
      turnDetection: "server_vad",
      temperature: DEFAULT_TEMPERATURE,
      toolsEnabled: capabilities.supportsTools,
    },
    capabilities,
  )
}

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
    model: Flag.String("model").pipe(
      Flag.withDefault(DEFAULT_MODEL),
      Flag.withDescription("Realtime model slug"),
    ),
    out: Flag.String("out").pipe(
      Flag.optional,
      Flag.withDescription("Save the spoken reply as a 24 kHz WAV file"),
    ),
    voice: Flag.String("voice").pipe(
      Flag.optional,
      Flag.withDescription("Output voice name"),
    ),
  },
  ({ text, model, out, voice }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const fs = yield* FileSystem.FileSystem
      const speaker = yield* Speaker
      const settings = buildSaySettings(model, voice)

      const session = yield* client.openSession
      const player = yield* openSpeakerIfNeeded(speaker, out)
      const audioChunksRef = yield* Ref.make<ReadonlyArray<Uint8Array>>([])
      const transcriptRef = yield* Ref.make("")
      const doneRef = yield* Ref.make(false)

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
              yield* Ref.update(audioChunksRef, (chunks) => [...chunks, pcm])
              if (Option.isSome(player)) {
                yield* player.value.write(pcm).pipe(Effect.ignore)
              }
              return
            }
            if (event.type === "transcript.item" && event.item.role === "assistant") {
              yield* Ref.set(transcriptRef, event.item.text)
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
              const alreadyDone = yield* Ref.getAndSet(doneRef, true)
              if (!alreadyDone) {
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

      const chunks = yield* Ref.get(audioChunksRef)
      const transcript = yield* Ref.get(transcriptRef)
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
