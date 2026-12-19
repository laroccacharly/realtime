import { Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"

import { ALLOWED_HOST, FORBIDDEN_STATUS } from "../constants.ts"
import { CROSS_ORIGIN_MESSAGE, FORBIDDEN_HOST_MESSAGE } from "../errors.ts"

const forbidden = (message: string) =>
  HttpServerResponse.jsonUnsafe({ message }, { status: FORBIDDEN_STATUS })

// Tailscale serve forwards HTTPS to plain HTTP, so a page it serves sends an https Origin.
const isSameOrigin = (origin: string, host: string) =>
  origin === `http://${host}` || origin === `https://${host}`

// Blocks DNS rebinding (an unknown Host) and other sites' pages (a foreign Origin), like portless's
// loopback guard, but also lets in the tailnet name, so the server answers through Tailscale serve.
const rejectionFor = (
  request: HttpServerRequest.HttpServerRequest,
): Option.Option<HttpServerResponse.HttpServerResponse> => {
  const host = request.headers["host"] ?? ""
  if (!ALLOWED_HOST.test(host)) return Option.some(forbidden(FORBIDDEN_HOST_MESSAGE))
  const origin = request.headers["origin"]
  if (origin !== undefined && !isSameOrigin(origin, host)) {
    return Option.some(forbidden(CROSS_ORIGIN_MESSAGE))
  }
  return Option.none()
}

export const hostGuardMiddleware = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest
> =>
  HttpServerRequest.HttpServerRequest.use((request) =>
    Option.match(rejectionFor(request), {
      onNone: () => app,
      onSome: Effect.succeed,
    }),
  )
