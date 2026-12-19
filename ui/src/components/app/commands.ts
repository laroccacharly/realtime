import { Effect, Schema } from "effect"
import { Command } from "effect/ui"
import { HtmlFiles } from "effect/ui/html"
import { Toaster } from "effect/ui/kit"

import { SessionSettings } from "#shared"
import { GetSession } from "#queries/get-session"
import { ListSessions } from "#queries/list-sessions"
import { SessionBridge } from "../../services/session-bridge.ts"

export class StartSession extends Command.Service<StartSession>()("app/StartSession", {
  args: { settings: SessionSettings },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return ({ settings }) => bridge.startSession(settings)
    }),
  )
}

export class UpdateSession extends Command.Service<UpdateSession>()("app/UpdateSession", {
  args: { settings: SessionSettings },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return ({ settings }) => bridge.updateSession(settings)
    }),
  )
}

export class StopSession extends Command.Service<StopSession>()("app/StopSession", {
  invalidates: () => [ListSessions, GetSession],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return () => bridge.stopSession
    }),
  )
}

export class RefreshSessions extends Command.Service<RefreshSessions>()("app/RefreshSessions", {
  invalidates: () => [ListSessions, GetSession],
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export class SendText extends Command.Service<SendText>()("app/SendText", {
  args: { text: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return ({ text }) => bridge.sendText(text)
    }),
  )
}

export class SendImageFile extends Command.Service<SendImageFile>()("app/SendImageFile", {
  args: { file: Schema.instanceOf(File), caption: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      const toaster = yield* Toaster
      return ({ file, caption }) =>
        HtmlFiles.readAsDataUrl(file).pipe(
          Effect.flatMap((dataUrl) => bridge.sendImage(dataUrl, caption)),
          Effect.catch(() =>
            toaster.add({
              id: "image-read-error",
              title: "Could not read image",
              description: file.name,
              type: "error",
            }),
          ),
        )
    }),
  )
}

export class CommitAudio extends Command.Service<CommitAudio>()("app/CommitAudio", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return () => bridge.commitAudio
    }),
  )
}

export class ClearAudio extends Command.Service<ClearAudio>()("app/ClearAudio", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return () => bridge.clearAudio
    }),
  )
}

export class CancelResponse extends Command.Service<CancelResponse>()("app/CancelResponse", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return () => bridge.cancelResponse
    }),
  )
}

export class ToggleMic extends Command.Service<ToggleMic>()("app/ToggleMic", {
  args: { enable: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const bridge = yield* SessionBridge
      return ({ enable }) => bridge.toggleMic(enable)
    }),
  )
}

export class PostToast extends Command.Service<PostToast>()("app/PostToast", {
  args: {
    id: Schema.String,
    title: Schema.String,
    description: Schema.String,
    kind: Schema.Literals(["info", "error"]),
  },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster
      return ({ id, title, description, kind }) =>
        toaster.add({ id, title, description, type: kind })
    }),
  )
}
