export const TARGET_SAMPLE_RATE = 24_000
// The cushion a reply starts with; doubles up to MAX_PLAYBACK_PREBUFFER_SEC after mid-reply underruns.
export const PLAYBACK_PREBUFFER_SEC = 0.15
export const MAX_PLAYBACK_PREBUFFER_SEC = 0.8
// Less queued audio than this counts as running dry.
export const MIN_SCHEDULE_LEAD_SEC = 0.02
export const MAX_RECORDED_CONTEXT_STATES = 20
// How often the player reports to the server while a session is live.
export const PLAYBACK_REPORT_INTERVAL = "3 seconds"
export const WORKLET_URL = "/audio-worklet.js"
export const MAX_RAW_EVENTS = 300
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const QUERY_STALE_TIME = "5 seconds"
export const HEALTH_POLL_INTERVAL = "10 seconds"
export const SESSIONS_POLL_INTERVAL = "15 seconds"
