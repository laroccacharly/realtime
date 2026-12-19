import { Array, Option } from "effect"

import {
  emptyUsage,
  type SessionUsage,
  type ToolCallRecord,
  type TranscriptItem,
  type TranscriptRole,
  type TranscriptStatus,
} from "#shared"
import type { OpenRouterUsagePayload } from "./codec.ts"

export interface PendingToolCall {
  readonly callId: string
  readonly responseId: string
  readonly name: string
  readonly argumentsJson: string
  readonly createdAt: string
}

export interface TrackedTranscript {
  readonly seq: number
  readonly item: TranscriptItem
}

export interface SessionRuntimeState {
  readonly nextSeq: number
  readonly transcripts: ReadonlyMap<string, TrackedTranscript>
  readonly activeAssistantItemId: Option.Option<string>
  readonly activeResponseId: Option.Option<string>
  readonly pendingToolCalls: ReadonlyArray<PendingToolCall>
  readonly cancelledCallIds: ReadonlySet<string>
  readonly turnGeneration: number
  readonly usage: SessionUsage
}

export const initialRuntimeState = (): SessionRuntimeState => ({
  nextSeq: 1,
  transcripts: new Map(),
  activeAssistantItemId: Option.none(),
  activeResponseId: Option.none(),
  pendingToolCalls: [],
  cancelledCallIds: new Set(),
  turnGeneration: 0,
  usage: emptyUsage(),
})

const nextActiveAssistantId = (
  current: Option.Option<string>,
  role: TranscriptRole,
  id: string,
  status: TranscriptStatus,
): Option.Option<string> => {
  if (role === "assistant" && status === "streaming") return Option.some(id)
  if (Option.contains(current, id) && status !== "streaming") return Option.none()
  return current
}

const nextTextValue = (
  existing: Option.Option<TrackedTranscript>,
  fullText?: string,
  delta?: string,
): string => {
  if (fullText !== undefined) return fullText
  const previous = Option.match(existing, {
    onNone: () => "",
    onSome: (entry) => entry.item.text,
  })
  return `${previous}${delta ?? ""}`
}

const nextSequence = (existing: Option.Option<TrackedTranscript>, nextSeq: number): number => {
  if (Option.isNone(existing)) return nextSeq + 1
  return nextSeq
}

export const upsertTranscriptDelta = (
  state: SessionRuntimeState,
  input: {
    readonly id: string
    readonly role: TranscriptRole
    readonly delta?: string
    readonly fullText?: string
    readonly status: TranscriptStatus
    readonly imageAttached?: boolean
    readonly timestamp: string
  },
): { readonly state: SessionRuntimeState; readonly entry: TrackedTranscript } => {
  const existing = Option.fromUndefinedOr(state.transcripts.get(input.id))
  const seq = Option.match(existing, {
    onNone: () => state.nextSeq,
    onSome: (entry) => entry.seq,
  })
  const nextSeq = nextSequence(existing, state.nextSeq)
  const existingImage = Option.match(existing, {
    onNone: () => false,
    onSome: (entry) => entry.item.imageAttached,
  })
  const existingCreatedAt = Option.match(existing, {
    onNone: () => input.timestamp,
    onSome: (entry) => entry.item.createdAt,
  })
  const item: TranscriptItem = {
    id: input.id,
    role: input.role,
    text: nextTextValue(existing, input.fullText, input.delta),
    status: input.status,
    imageAttached: input.imageAttached ?? existingImage,
    createdAt: existingCreatedAt,
  }
  const entry: TrackedTranscript = { seq, item }
  const transcripts = new Map(state.transcripts)
  transcripts.set(input.id, entry)
  const activeAssistantItemId = nextActiveAssistantId(
    state.activeAssistantItemId,
    input.role,
    input.id,
    input.status,
  )
  return {
    state: { ...state, nextSeq, transcripts, activeAssistantItemId },
    entry,
  }
}

export const interruptActiveAssistant = (
  state: SessionRuntimeState,
): {
  readonly state: SessionRuntimeState
  readonly interrupted: Option.Option<TrackedTranscript>
} => {
  if (Option.isNone(state.activeAssistantItemId)) {
    return {
      state: { ...state, turnGeneration: state.turnGeneration + 1 },
      interrupted: Option.none(),
    }
  }
  const id = state.activeAssistantItemId.value
  const existing = state.transcripts.get(id)
  if (existing === undefined) {
    return {
      state: {
        ...state,
        activeAssistantItemId: Option.none(),
        turnGeneration: state.turnGeneration + 1,
      },
      interrupted: Option.none(),
    }
  }
  const entry: TrackedTranscript = {
    seq: existing.seq,
    item: { ...existing.item, status: "interrupted" },
  }
  const transcripts = new Map(state.transcripts)
  transcripts.set(id, entry)
  return {
    state: {
      ...state,
      transcripts,
      activeAssistantItemId: Option.none(),
      turnGeneration: state.turnGeneration + 1,
    },
    interrupted: Option.some(entry),
  }
}

export const markNewVoiceTurn = (state: SessionRuntimeState): SessionRuntimeState => ({
  ...state,
  turnGeneration: state.turnGeneration + 1,
})

export const queuePendingToolCall = (
  state: SessionRuntimeState,
  call: PendingToolCall,
): SessionRuntimeState => ({
  ...state,
  pendingToolCalls: [...state.pendingToolCalls, call],
})

export const cancelToolCalls = (
  state: SessionRuntimeState,
  callIds: ReadonlyArray<string>,
): SessionRuntimeState => {
  const cancelledCallIds = new Set(state.cancelledCallIds)
  for (const id of callIds) {
    cancelledCallIds.add(id)
  }
  return {
    ...state,
    cancelledCallIds,
    pendingToolCalls: Array.filter(
      state.pendingToolCalls,
      (call) => !cancelledCallIds.has(call.callId),
    ),
  }
}

export const resolveResponseToolCalls = (
  state: SessionRuntimeState,
  responseId: string,
  status: string,
): {
  readonly state: SessionRuntimeState
  readonly runnable: ReadonlyArray<PendingToolCall>
  readonly dropped: ReadonlyArray<PendingToolCall>
} => {
  const matchesResponse = (call: PendingToolCall): boolean =>
    call.responseId === responseId || call.responseId === ""
  const matching = Array.filter(state.pendingToolCalls, matchesResponse)
  const remaining = Array.filter(state.pendingToolCalls, (call) => !matchesResponse(call))
  if (status !== "completed") {
    return {
      state: { ...state, pendingToolCalls: remaining },
      runnable: [],
      dropped: matching,
    }
  }
  const runnable = Array.filter(matching, (call) => !state.cancelledCallIds.has(call.callId))
  const dropped = Array.filter(matching, (call) => state.cancelledCallIds.has(call.callId))
  return {
    state: { ...state, pendingToolCalls: remaining },
    runnable,
    dropped,
  }
}

// OpenRouter reports the session's running total, so it replaces the last value.
export const setSessionCost = (
  state: SessionRuntimeState,
  costDollars: number,
): SessionRuntimeState => ({ ...state, usage: { ...state.usage, costDollars } })

export const addUsage = (
  current: SessionUsage,
  delta: Option.Option<OpenRouterUsagePayload>,
): SessionUsage =>
  Option.match(delta, {
    onNone: () => current,
    onSome: (usage) => {
      const inputTokens = Math.round(usage.input_tokens ?? 0)
      const outputTokens = Math.round(usage.output_tokens ?? 0)
      const totalTokens = Math.round(usage.total_tokens ?? inputTokens + outputTokens)
      return {
        inputTokens: current.inputTokens + inputTokens,
        outputTokens: current.outputTokens + outputTokens,
        totalTokens: current.totalTokens + totalTokens,
        inputAudioTokens:
          current.inputAudioTokens + Math.round(usage.input_token_details?.audio_tokens ?? 0),
        inputTextTokens:
          current.inputTextTokens + Math.round(usage.input_token_details?.text_tokens ?? 0),
        inputImageTokens:
          current.inputImageTokens + Math.round(usage.input_token_details?.image_tokens ?? 0),
        outputAudioTokens:
          current.outputAudioTokens + Math.round(usage.output_token_details?.audio_tokens ?? 0),
        outputTextTokens:
          current.outputTextTokens + Math.round(usage.output_token_details?.text_tokens ?? 0),
        costDollars: current.costDollars,
      }
    },
  })

export const shouldContinueAfterTools = (params: {
  readonly autoContinueAfterTool: boolean
  readonly turnGenerationBefore: number
  readonly turnGenerationAfter: number
  readonly sentAnyOutput: boolean
}): boolean =>
  params.sentAnyOutput &&
  !params.autoContinueAfterTool &&
  params.turnGenerationAfter === params.turnGenerationBefore

export const toToolCallRecord = (
  call: PendingToolCall,
  status: ToolCallRecord["status"],
  outputJson: Option.Option<string>,
  completedAt: Option.Option<string>,
): ToolCallRecord => ({
  callId: call.callId,
  name: call.name,
  argumentsJson: call.argumentsJson,
  outputJson,
  status,
  createdAt: call.createdAt,
  completedAt,
})
