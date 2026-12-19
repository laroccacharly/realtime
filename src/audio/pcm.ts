import { Array } from "effect"

import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from "#shared"

const WAV_HEADER_BYTES = 44
const BYTES_PER_SAMPLE = 2

export const encodeBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64")

export const decodeBase64 = (base64: string): Uint8Array =>
  new Uint8Array(Buffer.from(base64, "base64"))

export const concatenatePcm = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  const totalBytes = Array.reduce(chunks, 0, (total, chunk) => total + chunk.byteLength)
  const out = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export const encodeWav = (pcm: Uint8Array): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(WAV_HEADER_BYTES + pcm.byteLength)
  const view = new DataView(out.buffer)
  const writeAscii = (offset: number, text: string) =>
    out.set(new TextEncoder().encode(text), offset)

  writeAscii(0, "RIFF")
  view.setUint32(4, 36 + pcm.byteLength, true)
  writeAscii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, AUDIO_CHANNELS, true)
  view.setUint32(24, AUDIO_SAMPLE_RATE, true)
  view.setUint32(28, AUDIO_SAMPLE_RATE * AUDIO_CHANNELS * BYTES_PER_SAMPLE, true)
  view.setUint16(32, AUDIO_CHANNELS * BYTES_PER_SAMPLE, true)
  view.setUint16(34, BYTES_PER_SAMPLE * 8, true)
  writeAscii(36, "data")
  view.setUint32(40, pcm.byteLength, true)
  out.set(pcm, WAV_HEADER_BYTES)
  return out
}
