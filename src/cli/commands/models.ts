import { Array, Console, Effect } from "effect"
import { Command } from "effect/cli"

import { RealtimeClient, type RealtimeModel } from "#shared"

const toolsLabel = (supported: boolean): string => {
  if (supported) return "tools"
  return "no-tools"
}

const formatModelLine = (model: RealtimeModel): string => {
  const flags: string[] = [
    `out:${Array.join(model.capabilities.outputModalities, "+")}`,
    toolsLabel(model.capabilities.supportsTools),
  ]
  if (model.capabilities.supportsImageInput) flags.push("image")
  if (model.capabilities.configureOnce) flags.push("configure-once")
  return `${model.id}\t[${Array.join(flags, ", ")}]`
}

export const modelsCommand = Command.make("models", {}, () =>
  Effect.gen(function* () {
    const client = yield* RealtimeClient
    const models = yield* client.models
    for (const model of models) {
      yield* Console.log(formatModelLine(model))
    }
  }),
).pipe(Command.withDescription("List supported OpenRouter realtime models"))
