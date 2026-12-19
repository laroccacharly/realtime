import { expect, it } from "bun:test"
import { Effect, Option } from "effect"
import { createDecoder } from "libopus-wasm"

import { encodeServerMessage, OPUS_RATE, type ServerMessage } from "#shared"
import { acquireEncoder, opusSender } from "../../src/adapters/opus.ts"
import { decodeOpus } from "../../ui/src/adapters/browser-audio.ts"
import { initialPlaybackSchedule, schedulePlaybackChunk } from "../../ui/src/adapters/playback-schedule.ts"

const itemId = "item_0123456789abcdefghijklmnop"
const input = new Int16Array(3 * OPUS_RATE + 101)
for (let i = 0; i < input.length; i++) input[i] = Math.round(9000 * Math.sin(i * 2 * Math.PI * 440 / OPUS_RATE))

const sendTurn = Effect.fn("opus.test.sendTurn")(function* (chunkSize: number): Effect.fn.Return<Array<ServerMessage>, never, import("effect/Scope").Scope> {
  const acquired = yield* acquireEncoder
  const encoder = Option.getOrThrow(acquired)
  const messages: Array<ServerMessage> = []
  const send = opusSender(encoder, (message) => Effect.sync(() => { messages.push(message) }))
  for (let i = 0; i < input.length; i += chunkSize) {
    const delta = new Uint8Array(input.slice(i, i + chunkSize).buffer).toBase64()
    yield* send({ type: "audio.delta", itemId, delta, sentAtMs: 1800000000000 + Math.round(i * 1000 / OPUS_RATE) })
  }
  yield* send({ type: "audio.done", itemId })
  return messages
}, Effect.scoped)

it("discards buffered samples on interruption and flushes only the next reply", () =>
  Effect.gen(function* () {
    const acquired = yield* acquireEncoder
    const encoder = Option.getOrThrow(acquired)
    const messages: Array<ServerMessage> = []
    const send = opusSender(encoder, (message) => Effect.sync(() => { messages.push(message) }))
    const delta = new Uint8Array(input.slice(0, 101).buffer).toBase64()
    yield* send({ type: "audio.delta", itemId, delta })
    yield* send({ type: "speech.started" })
    yield* send({ type: "audio.done", itemId })
    yield* send({ type: "audio.delta", itemId: "next", delta })
    yield* send({ type: "audio.done", itemId: "next" })

    expect(messages).toMatchObject([
      { type: "speech.started" },
      { type: "audio.done", itemId },
      { type: "audio.delta", itemId: "next", opus: { skip: encoder.getLookahead(), samples: 101 } },
      { type: "audio.done", itemId: "next" },
    ])
  }).pipe(Effect.scoped, Effect.runPromise))

for (const size of [960, 9600, 3101]) {
  it(`plays ${size}-sample deltas over a 15 KB/s link without gaps or losing the tail`, () => Effect.gen(function* () {
    const messages = yield* sendTurn(size)
    using decoder = yield* Effect.promise(() => createDecoder({ sampleRate: OPUS_RATE, channels: 1 }))
    let schedule = initialPlaybackSchedule()
    let arrival = 0
    let count = 0
    let energy = 0
    let bytes = 0
    for (const message of messages) {
      if (message.type !== "audio.delta" || message.opus === undefined) continue
      const pcm = decodeOpus(decoder, message.delta, message.opus)
      const length = encodeServerMessage(message).length + 4
      bytes += length
      // Reserve 4 KB/s for transcripts, control traffic and transport overhead.
      const sent = ((message.sentAtMs ?? 1800000003000) - 1800000000000) / 1000
      arrival = Math.max(arrival, sent) + length / 11000
      schedule = schedulePlaybackChunk(schedule, {
        itemId, durationSec: pcm.length / OPUS_RATE, contextNowSec: arrival, wallNowMs: arrival * 1000,
      }).state
      count += pcm.length
      for (const sample of pcm) energy += sample * sample
    }
    expect(count).toBe(input.length)
    expect(energy / count).toBeGreaterThan(1_000_000)
    expect(bytes / 3).toBeLessThan(11_000)
    expect(schedule.underruns).toBe(0)
    expect(messages.at(-1)?.type).toBe("audio.done")
  }).pipe(Effect.runPromise))
}
