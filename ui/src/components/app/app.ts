import { Layer } from "effect"
import { Component } from "effect/ui"
import { Toaster } from "effect/ui/kit"

import { RealtimeClient } from "#shared"
import { GetHealth } from "#queries/get-health"
import { GetSession } from "#queries/get-session"
import { ListModels } from "#queries/list-models"
import { ListSessions } from "#queries/list-sessions"
import { BrowserAudio } from "../../adapters/browser-audio.ts"
import { SessionBridge } from "../../services/session-bridge.ts"
import {
  CancelResponse,
  ClearAudio,
  CommitAudio,
  PostToast,
  RefreshSessions,
  SendImageFile,
  SendText,
  StartSession,
  StopSession,
  ToggleMic,
  UpdateSession,
} from "./commands.ts"
import { AppDef } from "./definition.ts"
import { initialModel } from "./model.ts"
import { subscriptions } from "./subscriptions.ts"
import { update } from "./update.ts"
import { appView } from "./view.ts"

export const AppNoDeps = AppDef.make({
  init: initialModel,
  update,
  subscriptions,
  view: appView,
})

const clientLayer = RealtimeClient.layer(globalThis.location.origin)
const bridgeLayer = SessionBridge.layer.pipe(
  Layer.provide(Layer.mergeAll(clientLayer, BrowserAudio.layer)),
)

const queriesLayer = Layer.mergeAll(
  GetHealth.layer,
  ListModels.layer,
  ListSessions.layer,
  GetSession.layer,
).pipe(Layer.provide(clientLayer))

const commandsLayer = Layer.mergeAll(
  StartSession.layer,
  UpdateSession.layer,
  StopSession.layer,
  SendText.layer,
  SendImageFile.layer,
  CommitAudio.layer,
  ClearAudio.layer,
  CancelResponse.layer,
  ToggleMic.layer,
  PostToast.layer,
  RefreshSessions.layer,
)

const appServicesLayer = Layer.mergeAll(queriesLayer, commandsLayer).pipe(
  Layer.provideMerge(Layer.mergeAll(bridgeLayer, Toaster.layer)),
)

export const App = AppNoDeps.pipe(Component.provide(appServicesLayer))
