import { Console, Effect, Match, Option, Stream } from "effect"
import { Command, Flag } from "effect/cli"

import {
  DEFAULT_INSTRUCTIONS,
  RealtimeClient,
  type ServerMessage,
  transcriptText,
} from "#shared"
import { Microphone, Speaker, type SpeakerSession, decodeBase64, encodeBase64 } from "../../audio/index.ts"
import { voiceFlags, voiceSettings } from "../voice.ts"

const errorPrefix = (fatal: boolean): string => {
  if (fatal) return "fatal"
  return "warn"
}

const handleTalkEvent = (
  event: ServerMessage,
  player: SpeakerSession,
): Effect.Effect<void> =>
  Match.value(event).pipe(
    Match.when({ type: "session.started" }, (ev) =>
      Console.error(`Live session ${ev.sessionId}. Speak now (Ctrl+C to stop).`),
    ),
    Match.when({ type: "speech.started" }, () => player.interrupt),
    Match.when({ type: "audio.delta" }, (ev) =>
      player
        .write(decodeBase64(ev.delta))
        .pipe(Effect.catch((error) => Console.error(`Speaker error: ${error.message}`))),
    ),
    Match.when({ type: "transcript.item" }, (ev) => {
      if (ev.item.status !== "done") return Effect.void
      return Console.log(`[${ev.item.role}] ${transcriptText(ev.item)}`)
    }),
    Match.when({ type: "tool.call" }, (ev) => {
      if (ev.call.status !== "completed" && ev.call.status !== "failed") return Effect.void
      const output = Option.getOrElse(ev.call.outputJson, () => "")
      return Console.error(`[tool ${ev.call.name}: ${ev.call.status}] ${output}`)
    }),
    Match.when({ type: "error" }, (ev) =>
      Console.error(`[${errorPrefix(ev.error.fatal)}] ${ev.error.message}`),
    ),
    Match.when({ type: "session.closed" }, (ev) =>
      Console.error(`Session closed (${ev.code}: ${ev.reason}). Tokens: ${ev.usage.totalTokens}`),
    ),
    Match.orElse(() => Effect.void),
  )

export const talkCommand = Command.make(
  "talk",
  {
    ...voiceFlags,
    mic: Flag.String("mic").pipe(
      Flag.optional,
      Flag.withDescription("PipeWire source node name for pw-record"),
    ),
  },
  ({ model, mic, voice }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const microphone = yield* Microphone
      const speaker = yield* Speaker
      const settings = voiceSettings(model, voice, DEFAULT_INSTRUCTIONS)

      yield* Console.error(`Connecting to ${settings.model} (headphones recommended)...`)
      const session = yield* client.openSession
      const player = yield* speaker.open

      yield* session.send({ type: "session.start", settings })

      yield* microphone.chunks(mic).pipe(
        Stream.runForEach((chunk) =>
          session.send({ type: "audio.append", audio: encodeBase64(chunk) }),
        ),
        Effect.catch((error) => Console.error(`Microphone error: ${error.message}`)),
        Effect.forkScoped,
      )

      yield* session.events.pipe(Stream.runForEach((event) => handleTalkEvent(event, player)))
    }).pipe(Effect.scoped),
).pipe(Command.withDescription("Hold a live voice conversation from the terminal"))
