import { BunServices, BunSocket } from "@effect/platform-bun"
import { Layer, Logger } from "effect"
import * as Credentials from "effect-lib/credentials"
import * as FileLogger from "effect-lib/logger"
import * as Portless from "effect-lib/portless"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"

import { APP_NAME, RealtimeClient } from "#shared"
import packageJson from "../../package.json" with { type: "json" }
import { Microphone, Speaker } from "../audio/index.ts"
import { Paths } from "../paths.ts"
import { ApiKey } from "../realtime/index.ts"
import { modelsCommand } from "./commands/models.ts"
import { openCommand } from "./commands/open.ts"
import { sayCommand } from "./commands/say.ts"
import { serveCommand, serviceCommand } from "./commands/serve.ts"
import { sessionsCommand } from "./commands/sessions.ts"
import { talkCommand } from "./commands/talk.ts"
import { discoverServerUrl } from "./discover.ts"

const secrets = Credentials.make([ApiKey])

const realtimeCli = Command.make(APP_NAME).pipe(
  Command.withDescription("Local voice and text client for OpenRouter's Realtime API"),
  Command.withSubcommands([
    serveCommand,
    serviceCommand,
    ...secrets.commands,
    modelsCommand,
    talkCommand,
    sayCommand,
    sessionsCommand,
    openCommand,
    FileLogger.logsCommand({ name: APP_NAME }),
  ]),
)

const AppLive = Layer.mergeAll(
  RealtimeClient.layer(discoverServerUrl),
  Portless.registryLayer(),
  Microphone.layer,
  Speaker.layer,
  Layer.succeed(Logger.LogToStderr, true),
).pipe(
  Layer.provideMerge(Paths.layer),
  Layer.provideMerge(secrets.layer(Credentials.bunKeyring())),
  Layer.provideMerge(
    Layer.mergeAll(BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor),
  ),
)

FileLogger.runMain(Command.run(realtimeCli, { version: packageJson.version }), {
  logger: { name: APP_NAME },
  services: AppLive,
})
