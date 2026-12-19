import { BunHttpServer, BunSocket } from "@effect/platform-bun"
import { Config, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"
import * as Portless from "effect-lib/portless"
import { FetchHttpClient, HttpMiddleware, HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { RealtimeApi, SERVICE_NAME } from "#shared"
import { BunBuild } from "../adapters/bun-build.ts"
import { COMPRESSION, SERVER_HOST, SERVER_PORT, SERVER_PORT_ENV } from "../constants.ts"
import { SessionStore, defaultDbLayer, makeDbLayer } from "../db/index.ts"
import { OpenRouterConfig, OpenRouterModels } from "../realtime/index.ts"
import { ActiveSessionCounter, realtimeHandlers } from "./handlers.ts"
import { hostGuardMiddleware } from "./host-guard.ts"
import { staticFilesRoutes } from "./static-files.ts"
import { buildUi } from "./ui-bundle.ts"
import { wsRoutes } from "./ws.ts"

const apiRoutes = HttpApiBuilder.layer(RealtimeApi).pipe(Layer.provide(realtimeHandlers))

const allRoutes = Layer.mergeAll(apiRoutes, wsRoutes, staticFilesRoutes)

const coreServicesLayer = Layer.mergeAll(
  SessionStore.layer,
  OpenRouterModels.layer,
  ActiveSessionCounter.layer,
  BunSocket.layerWebSocketConstructor,
  SecureRandom.layerWebCrypto,
).pipe(Layer.provideMerge(Layer.mergeAll(OpenRouterConfig.layer, FetchHttpClient.layer)))

const uiBuildLayer = Layer.effectDiscard(buildUi).pipe(Layer.provide(BunBuild.layer))

export interface ServerOptions {
  readonly port?: number
  readonly dbPath?: string
  readonly skipUiBuild?: boolean
}

const routesFor = (skipUiBuild: boolean) => {
  if (skipUiBuild) return allRoutes
  return allRoutes.pipe(Layer.provideMerge(uiBuildLayer))
}

const dbLayerFor = (dbPath?: string) => {
  if (dbPath === undefined) return defaultDbLayer
  return makeDbLayer(dbPath)
}

export const testServerLayer = (options: ServerOptions = {}) => {
  const services = coreServicesLayer.pipe(Layer.provideMerge(dbLayerFor(options.dbPath)))
  return HttpRouter.serve(routesFor(options.skipUiBuild ?? false), { disableLogger: true }).pipe(
    Layer.provideMerge(BunHttpServer.layer({ hostname: SERVER_HOST, port: options.port ?? 0 })),
    Layer.provideMerge(services),
  )
}

export const getServerUrl = Effect.gen(function* () {
  const server = yield* HttpServer.HttpServer
  return HttpServer.formatAddress(server.address)
})

// Registers the server with portless for the layer's lifetime, so the CLI finds it.
const registerLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* Portless.Registry
    const url = yield* getServerUrl
    yield* registry.register(SERVICE_NAME, url)
  }),
)

const configuredHttpServer = BunHttpServer.layerConfig({
  hostname: Config.succeed(SERVER_HOST),
  port: Config.Int(SERVER_PORT_ENV).pipe(Config.withDefault(SERVER_PORT)),
})

// A fixed port, so the Tailscale serve mapping keeps pointing at it across restarts.
export const registeredServerLayer = (options: { readonly skipUiBuild?: boolean } = {}) => {
  const services = coreServicesLayer.pipe(Layer.provideMerge(defaultDbLayer))
  return registerLayer.pipe(
    Layer.provide(
      HttpRouter.serve(routesFor(options.skipUiBuild ?? false), {
        disableLogger: true,
        // Compression matters over the tailnet: the UI bundle shrinks about threefold.
        middleware: (app) => app.pipe(HttpMiddleware.compression(COMPRESSION), hostGuardMiddleware),
      }),
    ),
    Layer.provideMerge(configuredHttpServer),
    Layer.provideMerge(services),
  )
}
