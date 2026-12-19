import { Console, Effect, Layer } from "effect"
import * as Systemd from "effect-lib/systemd"
import { Command, Flag } from "effect/cli"

import { SYSTEMD_SERVICE_NAME } from "#shared"
import { SERVER_PORT, SYSTEMD_RESTART_SECONDS, TAILSCALE_PORT } from "../../constants.ts"
import { getServerUrl, registeredServerLayer } from "../../server/index.ts"

const announceServer = Effect.gen(function* () {
  const url = yield* getServerUrl
  yield* Console.error(`realtime server listening at ${url}`)
})

const runForeground = (skipUiBuild: boolean) =>
  Layer.effectDiscard(announceServer).pipe(
    Layer.provide(registeredServerLayer({ skipUiBuild })),
    Layer.launch,
  )

export const serveCommand = Command.make(
  "serve",
  {
    skipUiBuild: Flag.Boolean("skip-ui-build").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Skip rebuilding the UI bundle at startup"),
    ),
  },
  ({ skipUiBuild }) => runForeground(skipUiBuild),
).pipe(Command.withDescription("Run the local realtime server in the foreground"))

export const serviceCommand = Systemd.serviceCommand({
  name: SYSTEMD_SERVICE_NAME,
  description: "OpenRouter Realtime local voice server",
  run: runForeground(false),
  restartSec: SYSTEMD_RESTART_SECONDS,
  port: SERVER_PORT,
  tailscalePort: TAILSCALE_PORT,
})
