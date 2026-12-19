import { Effect, Layer } from "effect"
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http"

import { HASHED_ASSET_PATH, IMMUTABLE_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL } from "../constants.ts"
import { Paths } from "../paths.ts"

// Bun names bundle chunks by content hash, so they never change; the page and the worklet keep stable names.
const cacheControlFor = (pathname: string): string => {
  if (HASHED_ASSET_PATH.test(pathname)) return IMMUTABLE_CACHE_CONTROL
  return REVALIDATE_CACHE_CONTROL
}

const withCacheControl = (response: HttpServerResponse.HttpServerResponse) =>
  HttpServerRequest.HttpServerRequest.use((request) => {
    const pathname = new URL(request.url, "http://localhost").pathname
    return response.pipe(
      HttpServerResponse.setHeader("Cache-Control", cacheControlFor(pathname)),
      Effect.succeed,
    )
  })

// Answers conditional requests with 304 and falls back to index.html for client routes.
export const staticFilesRoutes = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter
    const paths = yield* Paths
    const serveBundle = yield* HttpStaticServer.make({ root: paths.uiDistDir, spa: true })
    const handler = serveBundle.pipe(
      Effect.flatMap(withCacheControl),
      Effect.catch(HttpServerRespondable.toResponse),
    )
    yield* router.add("GET", "/*", handler)
  }),
)
