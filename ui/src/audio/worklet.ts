import { AUDIO_SAMPLE_RATE } from "#shared/constants"

const CHUNK_SAMPLES = 2400

declare class AudioWorkletProcessor {
  readonly port: MessagePort
  process(
    inputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
    outputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
    parameters: Record<string, Float32Array>,
  ): boolean
}

declare const sampleRate: number
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessor): void

const clampUnit = (value: number): number => {
  if (value < -1) return -1
  if (value > 1) return 1
  return value
}

const floatToInt16 = (sample: number): number => {
  if (sample < 0) return Math.round(sample * 32768)
  return Math.round(sample * 32767)
}

class Pcm24kProcessor extends AudioWorkletProcessor {
  private readonly output = new Int16Array(CHUNK_SAMPLES)
  private outIndex = 0
  private srcPos = 0
  private energySum = 0

  override process(inputs: ReadonlyArray<ReadonlyArray<Float32Array>>): boolean {
    const channel = inputs[0]?.[0]
    if (channel === undefined || channel.length === 0) {
      return true
    }

    const ratio = sampleRate / AUDIO_SAMPLE_RATE
    while (this.srcPos < channel.length) {
      const idx = Math.floor(this.srcPos)
      const frac = this.srcPos - idx
      const s0 = channel[idx] ?? 0
      const s1 = channel[idx + 1] ?? s0
      const clamped = clampUnit(s0 + (s1 - s0) * frac)
      this.energySum += clamped * clamped
      this.output[this.outIndex] = floatToInt16(clamped)
      this.outIndex += 1

      if (this.outIndex >= CHUNK_SAMPLES) {
        const rms = Math.sqrt(this.energySum / CHUNK_SAMPLES)
        const level = Math.min(Math.sqrt(rms) * 2.2, 1)
        const copy = new Int16Array(this.output)
        this.port.postMessage({ pcm: copy.buffer, level }, [copy.buffer])
        this.outIndex = 0
        this.energySum = 0
      }

      this.srcPos += ratio
    }
    this.srcPos -= channel.length
    return true
  }
}

registerProcessor("pcm-24k-processor", Pcm24kProcessor)
