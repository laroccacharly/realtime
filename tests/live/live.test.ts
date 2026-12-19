import { BunServices, BunSocket } from "@effect/platform-bun"
import { describe, expect, it } from "bun:test"
import { Array, Config, Duration, Effect, Exit, Layer, Ref, Scope, Stream, String } from "effect"
import * as Credentials from "effect-lib/credentials"
import { FetchHttpClient } from "effect/http"

import { DEFAULT_MODEL, RealtimeClient, type ServerMessage, type SessionSettings } from "#shared"
import { Paths } from "../../src/paths.ts"
import { getServerUrl, testServerLayer } from "../../src/server/index.ts"
import { runTest } from "../helpers/run.ts"

const TURN_TIMEOUT = Duration.seconds(30)

const isLiveEnabled = Config.String("LIVE").pipe(
  Config.withDefault(""),
  Effect.map((value) => value === "1"),
  Effect.orDie,
)

const settingsFor = (model: string, voice: string, toolsEnabled: boolean): SessionSettings => ({
  model,
  instructions: "Be brief. Reply in a few words.",
  voice,
  outputModality: "audio",
  turnDetection: "server_vad",
  temperature: 0.8,
  toolsEnabled,
})

// Runs the real server against OpenRouter, with the key from the environment or the keyring.
const withLiveClient = Effect.fn("test.live.withLiveClient")(function* <A, E>(
  body: Effect.Effect<A, E, RealtimeClient>,
) {
  const scope = yield* Scope.make()
  const serverLayer = testServerLayer({ port: 0, dbPath: ":memory:", skipUiBuild: true }).pipe(
    Layer.provideMerge(Layer.mergeAll(Paths.layer, Credentials.layer(Credentials.bunKeyring()))),
    Layer.provideMerge(BunServices.layer),
  )
  const context = yield* Layer.build(serverLayer).pipe(Scope.provide(scope))
  const url = yield* getServerUrl.pipe(Effect.provide(context))
  const clientLayer = RealtimeClient.layer(url).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, BunSocket.layerWebSocketConstructor)),
  )
  return yield* body.pipe(Effect.provide(clientLayer), Effect.ensuring(Scope.close(scope, Exit.void)))
})

// Sends one text turn and collects every server message until the reply (and any tool follow-up) is done.
const textTurn = Effect.fn("test.live.textTurn")(function* (
  settings: SessionSettings,
  text: string,
  repliesExpected: number,
) {
  const client = yield* RealtimeClient
  const session = yield* client.openSession
  const eventsRef = yield* Ref.make<ReadonlyArray<ServerMessage>>([])
  let assistantReplies = 0
  yield* session.send({ type: "session.start", settings })
  yield* session.events.pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        yield* Ref.update(eventsRef, Array.append(event))
        if (event.type === "session.started") {
          yield* session.send({ type: "text.send", text })
        }
        if (event.type === "transcript.item" && event.item.role === "assistant" && event.item.status === "done") {
          assistantReplies += 1
        }
        // Cost arrives after response.done, so it closes the turn.
        if (event.type === "usage.updated" && event.usage.costDollars > 0 && assistantReplies >= repliesExpected) {
          yield* session.send({ type: "session.stop" })
        }
        if (event.type === "session.closed") yield* session.close
      }),
    ),
    Effect.timeout(TURN_TIMEOUT),
  )
  return yield* Ref.get(eventsRef)
}, Effect.scoped)

const ofType = <T extends ServerMessage["type"]>(events: ReadonlyArray<ServerMessage>, type: T) =>
  Array.filter(events, (event): event is Extract<ServerMessage, { readonly type: T }> => event.type === type)

const expectSpokenReply = (events: ReadonlyArray<ServerMessage>) => {
  expect(ofType(events, "error")).toEqual([])
  expect(ofType(events, "audio.delta").length).toBeGreaterThan(0)
  const closed = ofType(events, "session.closed")
  expect(closed[0]?.reason).toBe("client_closed")
  expect(closed[0]?.usage.costDollars ?? 0).toBeGreaterThan(0)
}

const liveIt = <E>(name: string, body: Effect.Effect<void, E, RealtimeClient>) =>
  it(name, () =>
  runTest(
    Effect.gen(function* () {
      if (!(yield* isLiveEnabled)) return
      yield* withLiveClient(body)
    }),
  ))

describe("live OpenRouter realtime (LIVE=1)", () => {
  liveIt(
  "lists OpenAI Realtime protocol models only, default first",
  Effect.gen(function* () {
    const models = yield* RealtimeClient.use((client) => client.models)
    const ids = Array.map(models, (model) => model.id)
    expect(ids[0]).toBe(DEFAULT_MODEL)
    expect(Array.some(ids, String.startsWith("openai/gpt-live"))).toBe(false)
    expect(Array.some(ids, String.includes("scribe"))).toBe(false)
    expect(models[0]?.capabilities.supportsImageInput).toBe(true)
  }),
  )

  liveIt(
  `speaks a reply on ${DEFAULT_MODEL}`,
  Effect.gen(function* () {
    const events = yield* textTurn(settingsFor(DEFAULT_MODEL, "marin", false), "Say hello.", 1)
    expectSpokenReply(events)
  }),
  )

  liveIt(
  `calls the calculator tool and answers with its result on ${DEFAULT_MODEL}`,
  Effect.gen(function* () {
    const events = yield* textTurn(
      settingsFor(DEFAULT_MODEL, "marin", true),
      "What is 17 times 23? Use the calculate tool, then say only the number.",
      2,
    )
    expectSpokenReply(events)
    const calls = ofType(events, "tool.call")
    expect(Array.some(calls, (event) => event.call.name === "calculate" && event.call.status === "completed")).toBe(true)
    const replies = Array.filter(ofType(events, "transcript.item"), (event) => event.item.role === "assistant")
    expect(Array.some(replies, (event) => String.includes("391")(event.item.text))).toBe(true)
  }),
  )

  liveIt(
  "speaks a reply on google/gemini-3.8-live",
  Effect.gen(function* () {
    const events = yield* textTurn(settingsFor("google/gemini-3.8-live", "Puck", false), "Say hello.", 0)
    expectSpokenReply(events)
  }),
  )
})
