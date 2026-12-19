import { Effect, Option } from "effect"
import { createEncoder, type OpusEncoderHandle } from "libopus-wasm"

import { OPUS_BITRATE, OPUS_FRAME_SAMPLES, OPUS_PACKET_BYTES, OPUS_RATE, type ServerMessage } from "#shared"
import { OpusEncoderError } from "../errors.ts"

type Send = (message: ServerMessage) => Effect.Effect<void>

export const acquireEncoder = Effect.acquireRelease(
  Effect.tryPromise({
    try: () => createEncoder({
      sampleRate: OPUS_RATE,
      channels: 1,
      frameSize: OPUS_FRAME_SAMPLES,
      bitrate: OPUS_BITRATE,
      vbr: false,
    }),
    catch: (cause) => new OpusEncoderError({ cause }),
  }),
  (encoder) => Effect.sync(() => encoder.free()),
).pipe(Effect.option)

// Keep packet boundaries independent of provider deltas. Only the last packet needs padding.
export const opusSender = (encoder: OpusEncoderHandle, send: Send): Send => {
  const frame = new Int16Array(OPUS_FRAME_SAMPLES)
  const delay = encoder.getLookahead()
  let item = Option.none<string>()
  let buffered = 0
  let skip = delay

  const pack = (samples: Int16Array, finish: boolean) => {
    const available = buffered + samples.length
    let count = Math.floor(available / frame.length)
    if (finish) count = Math.ceil((available + delay) / frame.length)
    const packets = new Uint8Array(count * OPUS_PACKET_BYTES)
    let offset = 0
    for (let i = 0; i < count; i++) {
      const take = Math.min(frame.length - buffered, samples.length - offset)
      frame.set(samples.subarray(offset, offset + take), buffered)
      frame.fill(0, buffered + take)
      packets.set(encoder.encode(frame), i * OPUS_PACKET_BYTES)
      offset += take
      buffered = 0
    }
    frame.set(samples.subarray(offset), buffered)
    buffered += samples.length - offset
    if (finish) return { packets, length: available + delay }
    return { packets, length: count * frame.length }
  }

  return Effect.fnUntraced(function* (message: ServerMessage) {
    if (message.type === "speech.started") item = Option.none()
    if (message.type !== "audio.delta" && message.type !== "audio.done") return yield* send(message)
    const { itemId } = message
    if (!Option.contains(item, itemId)) {
      if (message.type === "audio.done") return yield* send(message)
      encoder.reset()
      item = Option.some(itemId)
      buffered = 0
      skip = delay
    }
    let samples = new Int16Array(0)
    const timing: { sentAtMs?: number } = {}
    if (message.type === "audio.delta") {
      samples = new Int16Array(Uint8Array.fromBase64(message.delta).buffer)
      if (message.sentAtMs !== undefined) timing.sentAtMs = message.sentAtMs
    }
    const { packets, length } = pack(samples, message.type === "audio.done")
    if (length > 0) {
      const opus = { skip, samples: length - skip }
      skip = 0
      yield* send({
        type: "audio.delta", itemId, delta: packets.toBase64(), opus,
        ...timing,
      })
    }
    if (message.type === "audio.done") {
      item = Option.none()
      yield* send(message)
    }
  })
}
