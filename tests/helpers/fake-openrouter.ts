import { Array, Function, Option, Predicate, Schema, String } from "effect"

import { encodeBase64 } from "../../src/audio/pcm.ts"

export interface RecordedFrame {
  readonly model: string
  readonly raw: string
  readonly json: Schema.JsonObject
}

export interface FakeOpenRouter {
  readonly origin: string
  readonly frames: Array<RecordedFrame>
  readonly authHeaders: Array<string>
  readonly connectedModels: Array<string>
  readonly close: () => Promise<void>
}

interface WsData {
  readonly model: string
  lastUserText: string
  responseCounter: number
  awaitingToolContinuation: boolean
}

const modalities = (...types: ReadonlyArray<string>) => Array.map(types, (type) => ({ type }))
const endpoint = (eventSchema: string) => ({ provider_name: "fake", event_schema: eventSchema })

// The shape of GET /api/alpha/realtime/models, trimmed to the fields the server reads.
export const FAKE_COST_PER_RESPONSE = 0.001

const SAMPLE_MODELS = {
  data: [
    {
      id: "openai/gpt-realtime-2.1",
      name: "OpenAI GPT Realtime 2.1",
      input_modalities: modalities("audio", "text", "image"),
      output_modalities: modalities("audio", "text"),
      endpoints: [endpoint("openai_realtime")],
    },
    {
      id: "google/gemini-3.8-live",
      name: "Google Gemini 3.8 Live",
      input_modalities: modalities("audio", "text", "image", "video"),
      output_modalities: modalities("audio", "text"),
      endpoints: [endpoint("openai_realtime")],
    },
    {
      id: "meta/muse-realtime-voice-1.0",
      name: "Meta Muse Realtime Voice",
      input_modalities: modalities("audio"),
      output_modalities: modalities("audio"),
      endpoints: [endpoint("openai_realtime")],
    },
    {
      id: "openai/gpt-live-1",
      name: "OpenAI GPT Live (native)",
      input_modalities: modalities("audio", "text"),
      output_modalities: modalities("audio", "text"),
      endpoints: [endpoint("gpt_live")],
    },
    {
      id: "elevenlabs/scribe-v2-realtime",
      name: "ElevenLabs Scribe v2 (native)",
      input_modalities: modalities("audio"),
      output_modalities: modalities("transcription"),
      endpoints: [endpoint("elevenlabs_scribe")],
    },
    {
      id: "inworld-ai/inworld-tts-2",
      name: "Inworld TTS 2 (native)",
      input_modalities: modalities("text"),
      output_modalities: modalities("audio"),
      endpoints: [endpoint("inworld_tts")],
    },
  ],
}

const JsonObjectCodec = Schema.fromJsonString(Schema.JsonObject)
const decodeObject = Schema.decodeUnknownOption(JsonObjectCodec)
const encodeObject = Schema.encodeSync(Schema.fromJsonString(Schema.Json))

const makeSineChunkBase64 = (samples = 480): string => {
  const bytes = new Uint8Array(samples * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < samples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 24_000) * 6000)
    view.setInt16(i * 2, sample, true)
  }
  return encodeBase64(bytes)
}

const SAMPLE_AUDIO_B64 = makeSineChunkBase64()

const sendJson = (ws: Bun.ServerWebSocket<WsData>, payload: Schema.JsonObject): void => {
  ws.sendText(encodeObject(payload))
}

const isJsonObject = (value?: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

const textFromPart = (part: Schema.Json): Option.Option<string> => {
  if (!isJsonObject(part)) return Option.none()
  const partType = part["type"]
  const partText = part["text"]
  if (partType === "input_text" && Predicate.isString(partText)) {
    return Option.some(partText)
  }
  return Option.none()
}

const isJsonArray = (value?: Schema.Json): value is Schema.JsonArray => Array.isArray(value)

const extractUserText = (frame: Schema.JsonObject): string => {
  const item = frame["item"]
  if (!isJsonObject(item)) return ""
  const content = item["content"]
  if (!isJsonArray(content)) return ""
  return Array.join(Array.getSomes(Array.map(content, textFromPart)), " ")
}

const itemFieldString = (frame: Schema.JsonObject, field: string): string => {
  const item = frame["item"]
  if (!isJsonObject(item)) return ""
  const value = item[field]
  if (Predicate.isString(value)) return value
  return ""
}

const rawFrameText = (rawMessage: string | Buffer): string => {
  if (Predicate.isString(rawMessage)) return rawMessage
  return new TextDecoder().decode(rawMessage)
}

const replyForPrompt = (prompt: string): string => {
  if (prompt === "") return "Hello from fake realtime!"
  return `Echo: ${prompt}`
}

const emitAssistantReply = (
  ws: Bun.ServerWebSocket<WsData>,
  text: string,
  responseId: string,
  itemId: string,
): void => {
  sendJson(ws, { type: "response.created", response: { id: responseId, status: "in_progress" } })
  sendJson(ws, {
    type: "response.output_audio.delta",
    response_id: responseId,
    item_id: itemId,
    delta: SAMPLE_AUDIO_B64,
  })
  sendJson(ws, {
    type: "response.output_audio_transcript.delta",
    response_id: responseId,
    item_id: itemId,
    delta: text,
  })
  sendJson(ws, {
    type: "response.output_audio.done",
    response_id: responseId,
    item_id: itemId,
  })
  sendJson(ws, {
    type: "response.output_audio_transcript.done",
    response_id: responseId,
    item_id: itemId,
    transcript: text,
  })
  sendJson(ws, {
    type: "response.done",
    response: {
      id: responseId,
      status: "completed",
      usage: {
        input_tokens: 12,
        output_tokens: 18,
        total_tokens: 30,
        input_token_details: { text_tokens: 12, audio_tokens: 0 },
        output_token_details: { audio_tokens: 18, text_tokens: 0 },
      },
    },
  })
  // OpenRouter reports the running session total after each response.
  sendJson(ws, {
    type: "openrouter.session.cost",
    cost_dollars: ws.data.responseCounter * FAKE_COST_PER_RESPONSE,
    duration_ms: ws.data.responseCounter * 1000,
  })
}

const handleTriggerResponse = (ws: Bun.ServerWebSocket<WsData>): void => {
  ws.data.responseCounter += 1
  const respId = `resp_${ws.data.responseCounter}`
  const itemId = `item_${ws.data.responseCounter}`
  const prompt = ws.data.lastUserText
  ws.data.lastUserText = ""

  if (String.includes("TRIGGER_TOOL")(prompt)) {
    ws.data.awaitingToolContinuation = true
    sendJson(ws, { type: "response.created", response: { id: respId, status: "in_progress" } })
    sendJson(ws, {
      type: "response.function_call_arguments.done",
      response_id: respId,
      call_id: `call_${ws.data.responseCounter}`,
      name: "calculate",
      arguments: '{"expression":"(14 * 3) + sqrt(16)"}',
    })
    sendJson(ws, {
      type: "response.done",
      response: {
        id: respId,
        status: "completed",
        usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 },
      },
    })
    return
  }

  if (String.includes("CANCELLED_TOOL")(prompt)) {
    sendJson(ws, { type: "response.created", response: { id: respId, status: "in_progress" } })
    sendJson(ws, {
      type: "response.function_call_arguments.done",
      response_id: respId,
      call_id: `call_cancel_${ws.data.responseCounter}`,
      name: "calculate",
      arguments: '{"expression":"2 + 2"}',
    })
    sendJson(ws, {
      type: "response.done",
      response: { id: respId, status: "cancelled" },
    })
    return
  }

  if (String.includes("NON_FATAL_ERROR")(prompt)) {
    sendJson(ws, {
      type: "error",
      error: {
        code: "unsupported_option",
        message: "Option not supported on this model",
        param: "audio.input.transcription",
        retryable: false,
      },
    })
    return
  }

  if (String.includes("FATAL_ERROR")(prompt)) {
    sendJson(ws, {
      type: "error",
      error: {
        code: "budget_exhausted",
        message: "Insufficient balance for session",
        retryable: false,
      },
    })
    ws.close(1008, "budget_exhausted")
    return
  }

  if (String.includes("INTERRUPT_ME")(prompt)) {
    sendJson(ws, { type: "response.created", response: { id: respId, status: "in_progress" } })
    sendJson(ws, {
      type: "response.output_audio.delta",
      response_id: respId,
      item_id: itemId,
      delta: SAMPLE_AUDIO_B64,
    })
    sendJson(ws, {
      type: "response.output_audio_transcript.delta",
      response_id: respId,
      item_id: itemId,
      delta: "Starting a long reply...",
    })
    sendJson(ws, {
      type: "input_audio_buffer.speech_started",
      audio_start_ms: 120,
      item_id: "user_speech_1",
    })
    return
  }

  emitAssistantReply(ws, replyForPrompt(prompt), respId, itemId)
}

const handleItemCreate = (ws: Bun.ServerWebSocket<WsData>, json: Schema.JsonObject): void => {
  const kind = itemFieldString(json, "type")
  if (kind !== "function_call_output") {
    ws.data.lastUserText = extractUserText(json)
    return
  }
  const output = itemFieldString(json, "output")
  ws.data.lastUserText = `Tool output: ${output}`
  if (!String.startsWith("google/gemini-")(ws.data.model)) return
  ws.data.awaitingToolContinuation = false
  ws.data.responseCounter += 1
  emitAssistantReply(
    ws,
    `Gemini result ${output}`,
    `resp_${ws.data.responseCounter}`,
    `item_${ws.data.responseCounter}`,
  )
}

const handleAudioCommit = (ws: Bun.ServerWebSocket<WsData>): void => {
  sendJson(ws, { type: "input_audio_buffer.committed", item_id: "user_audio_1" })
  sendJson(ws, {
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "user_audio_1",
    transcript: "Spoken test phrase",
  })
  if (!String.startsWith("google/gemini-")(ws.data.model)) return
  ws.data.responseCounter += 1
  emitAssistantReply(
    ws,
    "Heard spoken audio",
    `resp_${ws.data.responseCounter}`,
    `item_${ws.data.responseCounter}`,
  )
}

const handleWsMessage = (
  ws: Bun.ServerWebSocket<WsData>,
  rawMessage: string | Buffer,
  frames: Array<RecordedFrame>,
): void => {
  const raw = rawFrameText(rawMessage)
  const decoded = decodeObject(raw)
  if (Option.isNone(decoded)) return
  const json = decoded.value
  frames.push({ model: ws.data.model, raw, json })

  const eventType = json["type"]
  if (eventType === "session.update") {
    sendJson(ws, { type: "session.updated", session: json["session"] ?? {} })
    sendJson(ws, { type: "openrouter.keepalive" })
    sendJson(ws, { type: "openrouter.future_unknown_event", info: "ignored" })
    return
  }
  if (eventType === "conversation.item.create") {
    handleItemCreate(ws, json)
    return
  }
  if (eventType === "response.create") {
    if (ws.data.awaitingToolContinuation) {
      ws.data.awaitingToolContinuation = false
      ws.data.responseCounter += 1
      emitAssistantReply(
        ws,
        `The answer is 46. (${ws.data.lastUserText})`,
        `resp_${ws.data.responseCounter}`,
        `item_${ws.data.responseCounter}`,
      )
      ws.data.lastUserText = ""
      return
    }
    handleTriggerResponse(ws)
    return
  }
  if (eventType === "input_audio_buffer.commit") {
    handleAudioCommit(ws)
  }
}

export const startFakeOpenRouter = (): FakeOpenRouter => {
  const frames: Array<RecordedFrame> = []
  const authHeaders: Array<string> = []
  const connectedModels: Array<string> = []

  const server = Bun.serve<WsData>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, bunServer) => {
      const url = new URL(request.url)
      const auth = request.headers.get("authorization") ?? ""
      if (auth !== "") {
        authHeaders.push(auth)
      }

      if (url.pathname === "/api/alpha/realtime/models") {
        if (!String.startsWith("Bearer ")(auth)) {
          return Response.json({ error: { message: "Unauthorized" } }, { status: 401 })
        }
        return Response.json(SAMPLE_MODELS)
      }

      if (url.pathname === "/api/alpha/realtime") {
        if (!String.startsWith("Bearer ")(auth)) {
          return new Response("Unauthorized", { status: 401 })
        }
        const model = url.searchParams.get("model") ?? "openai/gpt-realtime-2.1"
        connectedModels.push(model)
        const upgraded = bunServer.upgrade(request, {
          data: {
            model,
            lastUserText: "",
            responseCounter: 0,
            awaitingToolContinuation: false,
          },
        })
        if (upgraded) return Function.constUndefined()
        return new Response("Upgrade failed", { status: 400 })
      }

      return new Response("Not found", { status: 404 })
    },
    websocket: {
      open: (ws) => {
        sendJson(ws, { type: "session.created", session: { id: "fake_sess" } })
      },
      message: (ws, rawMessage) => handleWsMessage(ws, rawMessage, frames),
    },
  })

  return {
    origin: server.url.origin,
    frames,
    authHeaders,
    connectedModels,
    close: () => server.stop(true),
  }
}
