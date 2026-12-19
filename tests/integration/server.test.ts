import { BunServices, BunSocket } from "@effect/platform-bun"
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import {
  Array,
  ConfigProvider,
  Effect,
  Exit,
  Layer,
  Option,
  Ref,
  Schema,
  Scope,
  Stream,
  String,
} from "effect"
import * as Credentials from "effect-lib/credentials"
import { FetchHttpClient } from "effect/http"

import {
  DEFAULT_MODEL,
  RealtimeClient,
  type ServerMessage,
  type SessionSettings,
} from "#shared"
import { Paths } from "../../src/paths.ts"
import { getServerUrl, testServerLayer } from "../../src/server/index.ts"
import {
  FAKE_COST_PER_RESPONSE,
  type FakeOpenRouter,
  startFakeOpenRouter,
} from "../helpers/fake-openrouter.ts"
import { runTest } from "../helpers/run.ts"

const makeSettings = (overrides: Partial<SessionSettings> = {}): SessionSettings => ({
  model: DEFAULT_MODEL,
  instructions: "Be concise.",
  voice: "marin",
  outputModality: "audio",
  turnDetection: "server_vad",
  temperature: 0.8,
  toolsEnabled: true,
  ...overrides,
})

const startServerWithKey = Effect.fn("test.startServerWithKey")(function* (
  origin: string,
  apiKey: Option.Option<string>,
) {
  const scope = yield* Scope.make()
  const configLayer = ConfigProvider.layer(
    ConfigProvider.fromEnvRecord({
      REALTIME_OPENROUTER_URL: origin,
      OPENROUTER_API_KEY: "",
    }),
  )
  const keyringLayer = apiKey.pipe(
    Option.match({
      onNone: () => Credentials.memoryKeyring(),
      onSome: (value) => Credentials.memoryKeyring({ OPENROUTER_API_KEY: value }),
    }),
    Credentials.layer,
  )
  const serverLayer = testServerLayer({ port: 0, dbPath: ":memory:", skipUiBuild: true }).pipe(
    Layer.provideMerge(Layer.mergeAll(Paths.layer, keyringLayer)),
    Layer.provideMerge(BunServices.layer),
    Layer.provideMerge(configLayer),
  )
  const context = yield* Layer.build(serverLayer).pipe(Scope.provide(scope))
  const url = yield* getServerUrl.pipe(Effect.provide(context))
  const clientLayer = RealtimeClient.layer(url).pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, BunSocket.layerWebSocketConstructor)),
  )
  return {
    url,
    clientLayer,
    stop: Scope.close(scope, Exit.void),
  }
})

const isAssistantReplyDone = (message: ServerMessage): boolean =>
  message.type === "transcript.item" &&
  message.item.role === "assistant" &&
  message.item.status === "done"

const isCostAtLeast = (message: ServerMessage, costDollars: number): boolean =>
  message.type === "usage.updated" && message.usage.costDollars >= costDollars - 1e-9

const driveSession = Effect.fn("test.driveSession")(function* <E>(
  events: Stream.Stream<ServerMessage, E>,
  onEvent: (latest: ServerMessage) => Effect.Effect<boolean, E>,
): Effect.fn.Return<ReadonlyArray<ServerMessage>, E> {
  const collectedRef = yield* Ref.make<ReadonlyArray<ServerMessage>>([])
  yield* events.pipe(
    Stream.mapEffect((message) =>
      Effect.gen(function* () {
        yield* Ref.update(collectedRef, (prev) => [...prev, message])
        return yield* onEvent(message)
      }),
    ),
    Stream.takeUntil((stop) => stop),
    Stream.runDrain,
  )
  return yield* Ref.get(collectedRef)
})

describe("realtime server integration", () => {
  let fake: FakeOpenRouter
  let serverUrl: string
  let clientLayer: Layer.Layer<RealtimeClient>
  let stopServer: Effect.Effect<void>

  beforeAll(() =>
    runTest(
      Effect.gen(function* () {
        fake = startFakeOpenRouter()
        const started = yield* startServerWithKey(fake.origin, Option.some("sk-test-123"))
        serverUrl = started.url
        clientLayer = started.clientLayer
        stopServer = started.stop
      }),
    ),
  )

  afterAll(() =>
    runTest(
      Effect.gen(function* () {
        yield* stopServer
        yield* Effect.promise(() => fake.close())
      }),
    ),
  )

  it("exposes health and filters native-protocol models from GET /api/models", () =>
    runTest(
      Effect.gen(function* () {
        const client = yield* RealtimeClient
        const health = yield* client.health
        const models = yield* client.models
        expect(health.ok).toBe(true)
        expect(health.hasApiKey).toBe(true)
        expect(Array.map(models, (m) => m.id)).toEqual([
          "openai/gpt-realtime-2.1",
          "google/gemini-3.8-live",
          "meta/muse-realtime-voice-1.0",
        ])
        expect(models[0]?.capabilities.supportsImageInput).toBe(true)
        expect(models[1]?.capabilities.outputModalities).toEqual(["audio"])
        expect(models[2]?.capabilities.supportsTools).toBe(false)
        expect(String.startsWith("http://127.0.0.1:")(serverUrl)).toBe(true)
      }).pipe(Effect.provide(clientLayer)),
    ))

  it("reports MissingApiKeyError with login hint when key is absent", () =>
    runTest(
      Effect.gen(function* () {
        const noKey = yield* startServerWithKey(fake.origin, Option.none())
        yield* Effect.gen(function* () {
          const client = yield* RealtimeClient
          const health = yield* client.health
          const modelsError = yield* client.models.pipe(Effect.flip)
          expect(health.hasApiKey).toBe(false)
          expect(modelsError.message).toContain("realtime login")
        }).pipe(Effect.provide(noKey.clientLayer), Effect.ensuring(noKey.stop))
      }),
    ))

  it("relays session.update, text, image, audio, transcripts, raw events, and persists to SQLite", () =>
    runTest(
      Effect.gen(function* () {
        const framesBefore = fake.frames.length
        const client = yield* RealtimeClient
        const session = yield* client.openSession
        yield* session.send({ type: "session.start", settings: makeSettings() })

        let stage = 0
        const events = yield* driveSession(session.events, (latest) =>
          Effect.gen(function* () {
            if (latest.type === "session.started" && stage === 0) {
              stage = 1
              yield* session.send({ type: "text.send", text: "Hello realtime" })
              return false
            }
            if (isAssistantReplyDone(latest) && stage === 1) {
              stage = 2
              yield* session.send({
                type: "image.send",
                dataUrl: "data:image/png;base64,iVBORw0KGgo=",
                text: "Describe this",
              })
              return false
            }
            if (isAssistantReplyDone(latest) && stage === 2) {
              stage = 3
              yield* session.send({ type: "audio.append", audio: "AAAA" })
              yield* session.send({ type: "audio.commit" })
              return false
            }
            if (isCostAtLeast(latest, 3 * FAKE_COST_PER_RESPONSE) && stage === 3) {
              stage = 4
              yield* session.send({ type: "session.stop" })
              return false
            }
            return latest.type === "session.closed"
          }),
        )

        const started = Array.findFirst(events, (e) => e.type === "session.started")
        expect(Option.isSome(started)).toBe(true)
        const sessionId = Option.match(started, {
          onNone: () => "",
          onSome: (ev) => {
            if (ev.type === "session.started") return ev.sessionId
            return ""
          },
        })

        const assistantTranscripts = Array.filter(
          events,
          (e) =>
            e.type === "transcript.item" && e.item.role === "assistant" && e.item.status === "done",
        )
        expect(assistantTranscripts.length).toBeGreaterThanOrEqual(2)
        expect(Array.some(events, (e) => e.type === "audio.delta")).toBe(true)
        expect(
          Array.some(events, (e) => e.type === "raw.event" && e.event.eventType === "session.update"),
        ).toBe(true)

        const sentUpstream = Array.drop(fake.frames, framesBefore)
        const sessionUpdate = Array.findFirst(
          sentUpstream,
          (f) => f.json["type"] === "session.update",
        )
        expect(Option.isSome(sessionUpdate)).toBe(true)
        if (Option.isSome(sessionUpdate)) {
          const sessionObj = sessionUpdate.value.json["session"] as Schema.JsonObject
          expect(sessionObj["type"]).toBe("realtime")
        }

        expect(
          Array.some(
            sentUpstream,
            (f) =>
              f.json["type"] === "conversation.item.create" &&
              String.includes("input_image")(f.raw),
          ),
        ).toBe(true)
        expect(
          Array.some(sentUpstream, (f) => f.json["type"] === "input_audio_buffer.append"),
        ).toBe(true)
        expect(
          Array.some(sentUpstream, (f) => f.json["type"] === "input_audio_buffer.commit"),
        ).toBe(true)

        const list = yield* client.listSessions()
        const fetched = yield* client.getSession(sessionId)
        expect(Array.some(list, (s) => s.id === sessionId)).toBe(true)
        expect(fetched.session.closeReason).toEqual(Option.some("client_closed"))
        expect(fetched.transcripts.length).toBeGreaterThanOrEqual(3)
        expect(fetched.session.usage.totalTokens).toBeGreaterThanOrEqual(60)
        expect(fetched.session.usage.costDollars).toBeCloseTo(3 * FAKE_COST_PER_RESPONSE)
      }).pipe(Effect.provide(clientLayer)),
    ))

  it("executes demo tools on completed response.done, skips cancelled ones, and omits response.create on Gemini Live", () =>
    runTest(
      Effect.gen(function* () {
        const client = yield* RealtimeClient
        const framesBeforeOpenAi = fake.frames.length

        const openAiEvents = yield* Effect.gen(function* () {
          const session = yield* client.openSession
          yield* session.send({ type: "session.start", settings: makeSettings() })
          let step = 0
          return yield* driveSession(session.events, (latest) =>
            Effect.gen(function* () {
              if (latest.type === "session.started" && step === 0) {
                step = 1
                yield* session.send({ type: "text.send", text: "TRIGGER_TOOL" })
                return false
              }
              if (
                latest.type === "transcript.item" &&
                latest.item.role === "assistant" &&
                latest.item.status === "done" &&
                step === 1
              ) {
                step = 2
                yield* session.send({ type: "text.send", text: "CANCELLED_TOOL" })
                return false
              }
              if (latest.type === "tool.call" && latest.call.status === "cancelled" && step === 2) {
                step = 3
                yield* session.send({ type: "session.stop" })
                return false
              }
              return latest.type === "session.closed"
            }),
          )
        }).pipe(Effect.scoped)

        const completedTool = Array.findFirst(
          openAiEvents,
          (e) =>
            e.type === "tool.call" &&
            e.call.name === "calculate" &&
            e.call.status === "completed",
        )
        expect(Option.isSome(completedTool)).toBe(true)
        if (Option.isSome(completedTool) && completedTool.value.type === "tool.call") {
          expect(Option.getOrElse(completedTool.value.call.outputJson, () => "")).toContain("46")
        }
        expect(
          Array.some(openAiEvents, (e) => e.type === "tool.call" && e.call.status === "cancelled"),
        ).toBe(true)

        const openAiUpstream = Array.drop(fake.frames, framesBeforeOpenAi)
        const toolOutIdx = Array.findFirstIndex(
          openAiUpstream,
          (f) =>
            f.json["type"] === "conversation.item.create" &&
            String.includes("function_call_output")(f.raw),
        )
        expect(Option.isSome(toolOutIdx)).toBe(true)
        if (Option.isSome(toolOutIdx)) {
          expect(openAiUpstream[toolOutIdx.value + 1]?.json["type"]).toBe("response.create")
        }

        const framesBeforeGemini = fake.frames.length
        const geminiEvents = yield* Effect.gen(function* () {
          const session = yield* client.openSession
          yield* session.send({
            type: "session.start",
            settings: makeSettings({ model: "google/gemini-3.8-live", voice: "Puck" }),
          })
          let started = false
          let stopped = false
          return yield* driveSession(session.events, (latest) =>
            Effect.gen(function* () {
              if (latest.type === "session.started" && !started) {
                started = true
                yield* session.send({ type: "text.send", text: "TRIGGER_TOOL" })
                return false
              }
              if (
                latest.type === "transcript.item" &&
                latest.item.role === "assistant" &&
                latest.item.status === "done" &&
                !stopped
              ) {
                stopped = true
                yield* session.send({ type: "session.stop" })
                return false
              }
              return latest.type === "session.closed"
            }),
          )
        }).pipe(Effect.scoped)

        expect(
          Array.some(
            geminiEvents,
            (e) =>
              e.type === "transcript.item" &&
              e.item.role === "assistant" &&
              String.includes("46")(e.item.text),
          ),
        ).toBe(true)
        const geminiUpstream = Array.drop(fake.frames, framesBeforeGemini)
        const geminiToolOutIdx = Array.findFirstIndex(
          geminiUpstream,
          (f) =>
            f.json["type"] === "conversation.item.create" &&
            String.includes("function_call_output")(f.raw),
        )
        expect(Option.isSome(geminiToolOutIdx)).toBe(true)
        if (Option.isSome(geminiToolOutIdx)) {
          expect(geminiUpstream[geminiToolOutIdx.value + 1]?.json["type"]).not.toBe(
            "response.create",
          )
        }
      }).pipe(Effect.provide(clientLayer)),
    ))

  it("handles interruption/truncate and non-fatal vs fatal errors with persistence", () =>
    runTest(
      Effect.gen(function* () {
        const framesBefore = fake.frames.length
        const client = yield* RealtimeClient
        const session = yield* client.openSession
        yield* session.send({ type: "session.start", settings: makeSettings() })

        let step = 0
        const events = yield* driveSession(session.events, (latest) =>
          Effect.gen(function* () {
            if (latest.type === "session.started" && step === 0) {
              step = 1
              yield* session.send({ type: "text.send", text: "INTERRUPT_ME" })
              return false
            }
            if (latest.type === "speech.started" && step === 1) {
              step = 2
              yield* session.send({ type: "playback.truncate", itemId: "item_1", audioEndMs: 250 })
              yield* session.send({ type: "text.send", text: "NON_FATAL_ERROR" })
              return false
            }
            if (latest.type === "error" && !latest.error.fatal && step === 2) {
              step = 3
              yield* session.send({ type: "text.send", text: "FATAL_ERROR" })
              return false
            }
            return latest.type === "session.closed"
          }),
        )

        const upstream = Array.drop(fake.frames, framesBefore)
        const truncateFrame = Array.findFirst(
          upstream,
          (f) => f.json["type"] === "conversation.item.truncate",
        )
        expect(Option.isSome(truncateFrame)).toBe(true)
        if (Option.isSome(truncateFrame)) {
          expect(truncateFrame.value.json["audio_end_ms"]).toBe(250)
        }

        const errors = Array.filter(events, (e) => e.type === "error")
        expect(errors.length).toBe(2)
        expect(errors[0]?.type === "error" && errors[0].error.fatal).toBe(false)
        expect(errors[1]?.type === "error" && errors[1].error.fatal).toBe(true)

        const closed = Array.findFirst(events, (e) => e.type === "session.closed")
        expect(Option.isSome(closed) && closed.value.type === "session.closed" && closed.value.code).toBe(
          1008,
        )

        const started = Array.findFirst(events, (e) => e.type === "session.started")
        if (Option.isSome(started) && started.value.type === "session.started") {
          const persisted = yield* client.getSession(started.value.sessionId)
          expect(persisted.errors.length).toBe(2)
          expect(persisted.session.closeCode).toEqual(Option.some(1008))
        }
      }).pipe(Effect.provide(clientLayer)),
    ))
})
