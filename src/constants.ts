export const OPENROUTER_DEFAULT_ORIGIN = "https://openrouter.ai"
export const OPENROUTER_URL_ENV = "REALTIME_OPENROUTER_URL"
export const OPENROUTER_REALTIME_WS_PATH = "/api/alpha/realtime"
export const OPENROUTER_MODELS_PATH = "/api/alpha/realtime/models"
export const OPENAI_REALTIME_EVENT_SCHEMA = "openai_realtime"
export const REALTIME_HOME_ENV = "REALTIME_HOME"
export const OPENROUTER_API_KEY_SECRET = "OPENROUTER_API_KEY"
export const OPENROUTER_TITLE = "realtime"
export const SERVER_HOST = "127.0.0.1"
// Fixed, so the Tailscale mapping, and so the tailnet URL, survive restarts.
export const SERVER_PORT = 4791
// Overrides SERVER_PORT, so tests run a server beside the installed one; 0 picks a free port.
export const SERVER_PORT_ENV = "REALTIME_PORT"
// The HTTPS port the tailnet reaches the server on; `realtime service install` maps it and `realtime service url` prints it.
export const TAILSCALE_PORT = 8464
// Hosts allowed in the Host header: loopback, and this machine's tailnet name, which Tailscale serve forwards.
export const ALLOWED_HOST = /^(127\.0\.0\.1|localhost|\[::1\]|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)(:\d+)?$/iu
export const FORBIDDEN_STATUS = 403
export const SYSTEMD_RESTART_SECONDS = 5
// Gzip only: Bun's brotli has no level knob and spends most of a second on the UI bundle, per request,
// for a body only a sixth smaller.
export const COMPRESSION = { algorithms: ["gzip"] } as const
export const HASHED_ASSET_PATH = /^\/[a-z]+-[a-z0-9]{8}\.[a-z0-9]+$/u
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable"
export const REVALIDATE_CACHE_CONTROL = "no-cache"
// The models list changes rarely; caching it spares a round trip to OpenRouter on every page load.
export const MODELS_CACHE_TTL = "5 minutes"
export const OPENROUTER_CONNECT_TIMEOUT = "15 seconds"
export const MAX_RAW_PAYLOAD_PREVIEW = 160
// Streaming deltas arrive tens of times a second; echoing each to the raw-event log floods the UI.
export const UNLOGGED_RAW_EVENT_TYPES: ReadonlySet<string> = new Set([
  "response.output_audio.delta",
  "response.output_audio_transcript.delta",
  "response.output_text.delta",
  "conversation.item.input_audio_transcription.delta",
  "input_audio_buffer.append",
])
export const MAX_DICE_COUNT = 20
export const MAX_DICE_SIDES = 1000
export const MIN_DICE_SIDES = 2
export const DEFAULT_DICE_SIDES = 6
export const DEFAULT_DICE_COUNT = 1
export const MISSING_KEY_HINT =
  "OPENROUTER_API_KEY is not set: run `realtime login` to store it, since the service does not inherit your shell's environment"
export const SERVER_NOT_RUNNING_HINT =
  "realtime-server is not running; start it with `realtime service install` or `realtime serve`"
