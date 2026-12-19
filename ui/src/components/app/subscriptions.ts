import { Clock, Effect, Match, Stream } from "effect"
import { Subscription } from "effect/ui"

import { SessionBridge, type BridgeEvent } from "../../services/session-bridge.ts"
import { AppMessage } from "./messages.ts"
import type { AppModel } from "./model.ts"

const toMessage = (event: BridgeEvent): AppMessage =>
  Match.value(event).pipe(
    Match.tag("Server", ({ message }) => AppMessage.ReceivedServerMessage({ message })),
    Match.tag("MicChanged", ({ active }) => AppMessage.MicStateChanged({ active })),
    Match.tag("MicLevel", ({ level }) => AppMessage.MicLevelUpdated({ level })),
    Match.tag("BridgeError", ({ message }) => AppMessage.BridgeErrored({ message })),
    Match.tag("Disconnected", () => AppMessage.BridgeDisconnected()),
    Match.exhaustive,
  )

const bridgeStream = Stream.unwrap(
  Effect.gen(function* () {
    const bridge = yield* SessionBridge
    return bridge.events.pipe(Stream.map(toMessage))
  }),
)

const clockStream = Stream.tick("1 second").pipe(
  Stream.mapEffect(() => Clock.currentTimeMillis),
  Stream.map((nowMs) => AppMessage.ClockTicked({ nowMs })),
)

// The clock only drives the session timer, so it ticks while connected, not on an idle page.
export const subscriptions = ({ model }: { readonly model: AppModel }) => [
  Subscription.make("session-bridge", bridgeStream),
  model.connected && Subscription.make("clock", clockStream),
]
