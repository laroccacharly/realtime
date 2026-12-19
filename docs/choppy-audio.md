# Choppy remote audio: why Opus fixed it

The remote browser played a few words, went silent for seconds, then resumed. Local playback was smooth. **The browser was running out of audio because the uncompressed stream needed about four times the available downstream bandwidth.** Switching server-to-browser playback to Opus fixed the choppiness on the affected device.

## How we isolated the problem

OpenAI and Gemini replies both stalled in Chrome on `omarchy` when connected to `gmk` over Tailscale. Despite different audio chunk sizes, both delivered only about 15–17 KB/s of audio payload to the remote player. Local tests on `gmk` kept up, even with CPU throttling or added network latency.

The server and browser reported different progress during the same Gemini reply (session `627ce8b2`):

- The server handled 3.03 seconds of audio in 1.94 seconds. At one point it had sent all 3.03 seconds, but the browser had received only 1.07 seconds.
- The browser's audio context stayed running and recorded no playback stops. It eventually received all the audio, but recorded eight buffer underruns and a peak increase in delivery delay of 10.07 seconds.

That put the bottleneck between the server's send path and the browser player. Increasing the playback buffer from 150 to 800 ms helped with brief timing variations, but couldn't make up for a sustained shortfall. We did **not** establish which network component limited throughput. The fix required no changes to Tailscale, Mullvad, or MTU settings.

## What changed

The server now uses `libopus-wasm` to compress assistant audio before sending it over the browser WebSocket. The browser decodes it back to PCM for the existing Web Audio player. OpenRouter traffic, microphone uploads, and CLI playback are unchanged.

| Audio format | Before Base64 | After Base64 |
| --- | ---: | ---: |
| 24 kHz mono, 16-bit PCM | 48 KB/s | 64 KB/s |
| 24 kHz mono, 32 kbps constant-bitrate Opus | 4 KB/s | ~5.3 KB/s |

That's about **92% less audio payload**. These figures exclude message headers, transcripts, and other traffic. Opus is lossy, but the smaller stream leaves room for that traffic on the measured connection.

1. The browser requests `playbackCodec: "opus"` in `session.start` when its decoder is available. The server keeps PCM if the client doesn't request Opus or encoder initialization fails.
2. The server packs 480 samples into each 20 ms, 80-byte Opus packet. It carries partial frames across provider chunks and flushes the final samples on `audio.done`.
3. The browser uses `opus.skip` and `opus.samples` to remove codec delay and final padding. It schedules the decoded samples with the existing adaptive buffer.

See [codec settings](../shared/constants.ts), [session negotiation](../src/realtime/session.ts), [server encoder](../src/adapters/opus.ts), and [browser decoder](../ui/src/adapters/browser-audio.ts).

## How to verify playback

Reload the remote browser, start a new session, and ask for a continuous 30-second reply. Inspect the service journal on the server:

```sh
journalctl --user -u realtime-server --since '5 minutes ago' -o cat
```

Match `audio.turn` and `playback.report` by `sessionId`:

- **`opusChunks`** should increase as the browser decodes audio. If `chunks` increases but `opusChunks` stays zero, check codec negotiation and whether the browser loaded the latest UI.
- **`underruns`** should stay at zero during uninterrupted speech. An empty queue after a reply finishes is normal.
- **`serverInFlightSec`** is the difference between server and browser audio totals. A temporary backlog is normal for fast-generating models. If the backlog persists while `queuedSec` is near zero and `maxTransitJitterMs` rises, investigate delivery again.

The [regression tests](../tests/unit/opus.test.ts) simulate a 15 KB/s connection with 4 KB/s reserved for other traffic. They check three provider chunk sizes, including one that doesn't align with Opus frames, and verify that playback preserves the sample count without underruns. The [browser test](../tests/e2e/app.spec.ts) checks that Opus reaches the browser. The user also confirmed smooth playback on the original remote connection.
