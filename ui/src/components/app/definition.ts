import { Html } from "effect/ui/html"

import { GetHealth } from "#queries/get-health"
import { GetSession } from "#queries/get-session"
import { ListModels } from "#queries/list-models"
import { ListSessions } from "#queries/list-sessions"
import { AppMessage } from "./messages.ts"
import { AppModel } from "./model.ts"

export const AppDef = Html.component({
  name: "RealtimeApp",
  model: AppModel,
  message: AppMessage,
  queries: {
    health: { query: GetHealth, args: () => ({}) },
    models: { query: ListModels, args: () => ({}) },
    sessions: { query: ListSessions, args: () => ({}) },
    sessionDetail: {
      query: GetSession,
      args: ({ model }) => ({ id: model.selectedHistoryId }),
    },
  },
})
