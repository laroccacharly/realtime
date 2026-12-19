import { Console, Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"

import { DEFAULT_SESSION_LIMIT, RealtimeClient, transcriptText } from "#shared"

const listSessionsCommand = Command.make(
  "ls",
  {
    limit: Flag.Int("limit").pipe(
      Flag.withDefault(DEFAULT_SESSION_LIMIT),
      Flag.withDescription("Maximum number of sessions to show"),
    ),
  },
  ({ limit }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const sessions = yield* client.listSessions(limit)
      if (sessions.length === 0) {
        yield* Console.log("No sessions recorded yet.")
        return
      }
      for (const session of sessions) {
        const status = Option.getOrElse(session.closeReason, () => "active")
        yield* Console.log(
          `${session.id}\t${session.startedAt}\t${session.model}\t${session.transcriptCount} msgs\t${session.usage.totalTokens} tok\t$${session.usage.costDollars.toFixed(4)}\t${status}`,
        )
      }
    }),
).pipe(Command.withDescription("List recorded realtime sessions"))

const showSessionCommand = Command.make(
  "show",
  {
    id: Argument.String("id").pipe(Argument.withDescription("Session ID")),
  },
  ({ id }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const detail = yield* client.getSession(id)
      const { session } = detail
      yield* Console.log(`Session: ${session.id}`)
      yield* Console.log(`Model:   ${session.model}`)
      yield* Console.log(`Started: ${session.startedAt}`)
      if (Option.isSome(session.endedAt)) {
        const reason = Option.getOrElse(session.closeReason, () => "closed")
        yield* Console.log(`Ended:   ${session.endedAt.value} (${reason})`)
      }
      yield* Console.log(
        `Usage:   $${session.usage.costDollars.toFixed(4)} · ${session.usage.totalTokens} tok (${session.usage.inputTokens} in / ${session.usage.outputTokens} out)`,
      )
      if (detail.transcripts.length > 0) {
        yield* Console.log("\nTranscript:")
        for (const item of detail.transcripts) {
          yield* Console.log(`  [${item.role}] ${transcriptText(item)}`)
        }
      }
      if (detail.toolCalls.length > 0) {
        yield* Console.log("\nTool calls:")
        for (const call of detail.toolCalls) {
          const out = Option.getOrElse(call.outputJson, () => "-")
          yield* Console.log(`  ${call.name} (${call.status}) args=${call.argumentsJson} out=${out}`)
        }
      }
      if (detail.errors.length > 0) {
        yield* Console.log("\nErrors:")
        for (const err of detail.errors) {
          const code = Option.getOrElse(err.code, () => "error")
          yield* Console.log(`  ${code}: ${err.message}`)
        }
      }
    }),
).pipe(Command.withDescription("Show full details for one recorded session"))

export const sessionsCommand = Command.make("sessions").pipe(
  Command.withDescription("Inspect recorded realtime sessions"),
  Command.withSubcommands([listSessionsCommand, showSessionCommand]),
)
