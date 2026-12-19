import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Socket } from "effect/socket"
import { BrowserHost } from "effect/ui/html"

import { App } from "./components/app/app.ts"
import { appRoot } from "./root.ts"

const Main = Layer.effectDiscard(BrowserHost.mountEffect(App, {}, appRoot()))

const program = Layer.launch(
  Main.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal)),
  ),
)

// The browser entry point, where the app mounts once.
// oxlint-disable-next-line ts-lint/no-run-promise
Effect.runFork(program)
