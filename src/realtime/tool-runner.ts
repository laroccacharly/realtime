import { Effect, Option, Ref, Schema } from "effect"

import { executeDemoTool } from "../tools/index.ts"
import { type ActiveBridge, nowIso, type SessionIo } from "./bridge.ts"
import { encodeFunctionCallOutput, encodeResponseCreate } from "./codec.ts"
import { type PendingToolCall, shouldContinueAfterTools, toToolCallRecord } from "./session-state.ts"

const ToolErrorOutputJson = Schema.fromJsonString(Schema.Struct({ error: Schema.String }))
const encodeToolError = Schema.encodeSync(ToolErrorOutputJson)

export const runSingleTool = Effect.fn("realtime.runSingleTool")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  call: PendingToolCall,
): Effect.fn.Return<boolean> {
  const latestBefore = yield* Ref.get(bridge.stateRef)
  if (latestBefore.cancelledCallIds.has(call.callId)) {
    const cancelledAt = yield* nowIso
    const record = toToolCallRecord(call, "cancelled", Option.none(), Option.some(cancelledAt))
    yield* io.store.upsertToolCall(bridge.sessionId, record)
    yield* io.sendToClient({ type: "tool.call", call: record })
    return false
  }

  const runningRecord = toToolCallRecord(call, "running", Option.none(), Option.none())
  yield* io.store.upsertToolCall(bridge.sessionId, runningRecord)
  yield* io.sendToClient({ type: "tool.call", call: runningRecord })

  const outcome = yield* executeDemoTool(call.name, call.argumentsJson).pipe(
    Effect.match({
      onFailure: (error) => ({
        status: "failed" as const,
        output: encodeToolError({ error: error.message }),
      }),
      onSuccess: (output) => ({ status: "completed" as const, output }),
    }),
  )

  const latestAfter = yield* Ref.get(bridge.stateRef)
  const finishedAt = yield* nowIso
  if (latestAfter.cancelledCallIds.has(call.callId)) {
    const record = toToolCallRecord(call, "cancelled", Option.none(), Option.some(finishedAt))
    yield* io.store.upsertToolCall(bridge.sessionId, record)
    yield* io.sendToClient({ type: "tool.call", call: record })
    return false
  }

  const finalRecord = toToolCallRecord(
    call,
    outcome.status,
    Option.some(outcome.output),
    Option.some(finishedAt),
  )
  yield* io.store.upsertToolCall(bridge.sessionId, finalRecord)
  yield* io.sendToClient({ type: "tool.call", call: finalRecord })
  yield* bridge.sendUpstream(
    encodeFunctionCallOutput(call.callId, outcome.output),
    "conversation.item.create",
  )
  return true
})

export const runToolsAndReply = Effect.fn("realtime.runToolsAndReply")(function* (
  io: SessionIo,
  bridge: ActiveBridge,
  calls: ReadonlyArray<PendingToolCall>,
  turnGenerationBefore: number,
): Effect.fn.Return<void> {
  let sentAnyOutput = false
  for (const call of calls) {
    const sent = yield* runSingleTool(io, bridge, call)
    if (sent) {
      sentAnyOutput = true
    }
  }

  const latestEnd = yield* Ref.get(bridge.stateRef)
  if (
    shouldContinueAfterTools({
      autoContinueAfterTool: bridge.capabilities.autoContinueAfterTool,
      turnGenerationBefore,
      turnGenerationAfter: latestEnd.turnGeneration,
      sentAnyOutput,
    })
  ) {
    yield* bridge.sendUpstream(encodeResponseCreate(), "response.create")
  }
})
