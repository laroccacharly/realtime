import { Cause, Context, Effect, Layer, Schema, type Scope, Stream, String } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Socket } from "effect/socket"

import { RealtimeApi } from "./api.ts"
import { WS_SESSION_PATH } from "./constants.ts"
import {
  MissingApiKeyError,
  OpenRouterModelsError,
  RealtimeClientError,
  SessionNotFoundError,
} from "./errors.ts"
import type { Health, RealtimeModel, SessionDetail, SessionSummary } from "./model.ts"
import {
  type ClientMessage,
  type ServerMessage,
  decodeServerMessage,
  encodeClientMessage,
} from "./protocol.ts"

export interface RealtimeSessionHandle {
  readonly send: (message: ClientMessage) => Effect.Effect<void, RealtimeClientError>
  readonly events: Stream.Stream<ServerMessage, RealtimeClientError>
  readonly close: Effect.Effect<void>
}

interface RealtimeClientShape {
  readonly baseUrl: Effect.Effect<string, RealtimeClientError>
  readonly health: Effect.Effect<Health, RealtimeClientError>
  readonly models: Effect.Effect<
    ReadonlyArray<RealtimeModel>,
    RealtimeClientError | MissingApiKeyError | OpenRouterModelsError
  >
  readonly listSessions: (
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<SessionSummary>, RealtimeClientError>
  readonly getSession: (
    id: string,
  ) => Effect.Effect<SessionDetail, RealtimeClientError | SessionNotFoundError>
  readonly openSession: Effect.Effect<RealtimeSessionHandle, RealtimeClientError, Scope.Scope>
}

const toWebSocketUrl = (httpUrl: string, path: string): string => {
  const url = new URL(path, httpUrl)
  if (url.protocol === "https:") {
    url.protocol = "wss:"
  } else {
    url.protocol = "ws:"
  }
  return url.href
}

const mapTransportError = (label: string) => (error: { readonly message?: string }) =>
  new RealtimeClientError({
    reason: "unreachable",
    message: `${label}: ${error.message ?? globalThis.String(error)}`,
  })

const isNormalClose = (error: Socket.SocketError): boolean =>
  Schema.is(Socket.SocketCloseError)(error.reason) &&
  (error.reason.code === 1000 || error.reason.code === 1001)

const decodeFrame = (frame: string): Effect.Effect<ServerMessage, RealtimeClientError> =>
  decodeServerMessage(frame).pipe(
    Effect.mapError(
      (error) =>
        new RealtimeClientError({
          reason: "protocol",
          message: `Invalid server message: ${error.message}`,
        }),
    ),
  )

const openTypedSession = Effect.fn("RealtimeClient.openTypedSession")(function* (
  wsUrl: string,
  wsConstructor: Socket.WebSocketConstructor["Service"],
): Effect.fn.Return<RealtimeSessionHandle, RealtimeClientError, Scope.Scope> {
  const socket = yield* Socket.makeWebSocket(wsUrl).pipe(
    Effect.provideService(Socket.WebSocketConstructor, wsConstructor),
  )
  const pull = yield* Socket.readerString(socket).pipe(
    Effect.mapError(
      (error) =>
        new RealtimeClientError({
          reason: "socket",
          message: `Could not connect to ${wsUrl}: ${error.message}`,
        }),
    ),
  )
  const writer = yield* socket.writer

  const send = (message: ClientMessage): Effect.Effect<void, RealtimeClientError> =>
    writer.write(encodeClientMessage(message)).pipe(
      Effect.mapError(
        (error) =>
          new RealtimeClientError({
            reason: "socket",
            message: `Failed to send ${message.type}: ${error.message}`,
          }),
      ),
    )

  const close: Effect.Effect<void> = writer
    .write(new Socket.CloseEvent(1000, "client_closed"))
    .pipe(Effect.ignore)

  const events = Stream.fromIterableEffectRepeat(
    pull.pipe(
      Effect.catch((error): Effect.Effect<never, Cause.Done | RealtimeClientError> => {
        if (isNormalClose(error)) return Cause.done()
        return Effect.fail(
          new RealtimeClientError({
            reason: "socket",
            message: `WebSocket closed: ${error.message}`,
          }),
        )
      }),
      Effect.flatMap((frames) => Effect.forEach(frames, decodeFrame, { concurrency: 1 })),
    ),
  )

  return { send, events, close }
})

const makeApiFor = (http: HttpClient.HttpClient, baseUrl: string) =>
  HttpApiClient.make(RealtimeApi, {
    transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(String.trimEnd(baseUrl))),
  }).pipe(Effect.provideService(HttpClient.HttpClient, http))

const resolveBaseUrl = <R>(
  baseUrlInput: string | Effect.Effect<string, RealtimeClientError, R>,
): Effect.Effect<string, RealtimeClientError, R> => {
  if (typeof baseUrlInput === "string") {
    return Effect.succeed(baseUrlInput)
  }
  return baseUrlInput
}

const listSessionsQuery = (limit?: number): { readonly limit?: number } => {
  if (limit === undefined) {
    return {}
  }
  return { limit }
}

export class RealtimeClient extends Context.Service<RealtimeClient, RealtimeClientShape>()(
  "realtime/shared/client/RealtimeClient",
) {
  // A URL effect runs at each call, so the CLI finds a server that started after it.
  static readonly layer = <R = never>(
    baseUrlInput: string | Effect.Effect<string, RealtimeClientError, R>,
  ): Layer.Layer<
    RealtimeClient,
    never,
    HttpClient.HttpClient | Socket.WebSocketConstructor | R
  > =>
    Layer.effect(
      RealtimeClient,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient
        const wsConstructor = yield* Socket.WebSocketConstructor
        const context = yield* Effect.context<R>()
        const baseUrl = resolveBaseUrl(baseUrlInput).pipe(Effect.provideContext(context))

        const apiClient = baseUrl.pipe(Effect.flatMap((url) => makeApiFor(http, url)))

        const health: RealtimeClientShape["health"] = Effect.gen(function* () {
          const api = yield* apiClient
          return yield* api.realtime.health().pipe(Effect.mapError(mapTransportError("health check failed")))
        })

        const models: RealtimeClientShape["models"] = Effect.gen(function* () {
          const api = yield* apiClient
          return yield* api.realtime.models().pipe(
            Effect.mapError((error) => {
              if (Schema.is(MissingApiKeyError)(error) || Schema.is(OpenRouterModelsError)(error)) {
                return error
              }
              return mapTransportError("loading models failed")(error)
            }),
          )
        })

        const listSessions = Effect.fn("RealtimeClient.listSessions")(function* (
          limit?: number,
        ): Effect.fn.Return<ReadonlyArray<SessionSummary>, RealtimeClientError> {
          const api = yield* apiClient
          return yield* api.realtime.listSessions({ query: listSessionsQuery(limit) })
            .pipe(Effect.mapError(mapTransportError("listing sessions failed")))
        })

        const getSession = Effect.fn("RealtimeClient.getSession")(function* (
          id: string,
        ): Effect.fn.Return<SessionDetail, RealtimeClientError | SessionNotFoundError> {
          const api = yield* apiClient
          return yield* api.realtime.getSession({ params: { id } }).pipe(
            Effect.mapError((error) => {
              if (Schema.is(SessionNotFoundError)(error)) {
                return error
              }
              return mapTransportError("loading session failed")(error)
            }),
          )
        })

        const openSession: RealtimeClientShape["openSession"] = Effect.gen(function* () {
          const url = yield* baseUrl
          return yield* openTypedSession(toWebSocketUrl(url, WS_SESSION_PATH), wsConstructor)
        })

        return RealtimeClient.of({
          baseUrl,
          health,
          models,
          listSessions,
          getSession,
          openSession,
        })
      }),
    )
}
