import { Console, Effect } from "effect"
import { Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { RealtimeClient } from "#shared"

export const openCommand = Command.make(
  "open",
  {
    printOnly: Flag.Boolean("print").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Only print the UI URL without launching a browser"),
    ),
  },
  ({ printOnly }) =>
    Effect.gen(function* () {
      const client = yield* RealtimeClient
      const url = yield* client.baseUrl
      yield* Console.log(url)
      if (printOnly) return
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      yield* spawner
        .exitCode(
          ChildProcess.make("xdg-open", [url], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(Effect.ignore)
    }),
).pipe(Command.withDescription("Print and open the local realtime UI URL"))
