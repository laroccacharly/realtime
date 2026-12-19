import { BunServices } from "@effect/platform-bun"
import { expect, test } from "@playwright/test"
import { Array, ConfigProvider, Effect, Exit, Layer, Scope, String } from "effect"
import * as Credentials from "effect-lib/credentials"

import { Paths } from "../../src/paths.ts"
import { getServerUrl, testServerLayer } from "../../src/server/index.ts"
import { type FakeOpenRouter, startFakeOpenRouter } from "../helpers/fake-openrouter.ts"

let fake: FakeOpenRouter
let serverUrl: string
let stopServer: Effect.Effect<void>

test.beforeAll(async () => {
  fake = startFakeOpenRouter()
  const scope = Scope.makeUnsafe()
  const configLayer = ConfigProvider.layer(
    ConfigProvider.fromEnvRecord({
      REALTIME_OPENROUTER_URL: fake.origin,
      OPENROUTER_API_KEY: "",
    }),
  )
  const serverLayer = testServerLayer({ port: 0, dbPath: ":memory:", skipUiBuild: false }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Paths.layer,
        Credentials.layer(Credentials.memoryKeyring({ OPENROUTER_API_KEY: "sk-e2e-test" })),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
    Layer.provideMerge(configLayer),
  )
  const context = await serverLayer.pipe(Layer.build, Scope.provide(scope), Effect.runPromise)
  serverUrl = await getServerUrl.pipe(Effect.provide(context), Effect.runPromise)
  stopServer = Scope.close(scope, Exit.void)
})

test.afterAll(async () => {
  await Effect.runPromise(stopServer)
  await fake.close()
})

const upstreamCount = (eventType: string): number =>
  Array.filter(fake.frames, (frame) => frame.json["type"] === eventType).length

test("starts a session, sends text, inspects raw events, toggles mic, and views history", async ({
  page,
}) => {
  let sawOpus = false
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string" && String.includes('"opus":')(payload)) sawOpus = true
    })
  })
  await page.goto(serverUrl)

  await expect(page.getByTestId("session-status")).toContainText("Idle")
  await expect(page.getByTestId("select-model")).toContainText("openai/gpt-realtime-2.1")

  // Start session
  await page.getByTestId("session-start-btn").click()
  await expect(page.getByTestId("session-status")).toContainText("Live")

  // Send text turn and wait for assistant reply
  await page.getByTestId("text-turn-input").fill("Hello browser e2e")
  await page.getByTestId("send-text-btn").click()

  await expect(page.getByTestId("transcript-user").first()).toContainText("Hello browser e2e")
  await expect(page.getByTestId("transcript-assistant").first()).toContainText(
    "Echo: Hello browser e2e",
  )

  expect(sawOpus).toBe(true)

  // Open raw event viewer drawer and verify events
  await page.getByTestId("raw-events-toggle").click()
  await expect(page.getByTestId("raw-events-drawer")).toBeVisible()
  await expect(page.getByTestId("raw-events-drawer")).toContainText("session.update")
  await expect(page.getByTestId("raw-events-drawer")).toContainText(
    "response.output_audio_transcript.done",
  )
  await page.getByRole("button", { name: "Close" }).click()

  // Chromium's fake microphone must reach OpenRouter as PCM16 appends
  const micBtn = page.getByTestId("mic-toggle-btn")
  await micBtn.click()
  await expect(micBtn).toContainText("Mute mic")
  await expect.poll(() => upstreamCount("input_audio_buffer.append")).toBeGreaterThan(2)
  await micBtn.click()
  await expect(micBtn).toContainText("Start mic")

  // Speech over a playing reply stops playback and truncates it upstream
  await page.getByTestId("text-turn-input").fill("INTERRUPT_ME")
  await page.getByTestId("send-text-btn").click()
  await expect.poll(() => upstreamCount("conversation.item.truncate")).toBe(1)
  await expect(page.getByTestId("transcript-assistant").last()).toContainText("interrupted", {
    ignoreCase: true,
  })

  // A non-fatal provider error shows as a toast in the bottom-right corner
  await page.getByTestId("text-turn-input").fill("NON_FATAL_ERROR")
  await page.getByTestId("send-text-btn").click()
  const toast = page.locator(".toast-root").filter({ hasText: "Option not supported" })
  await expect(toast).toBeVisible()
  const box = await toast.boundingBox()
  const viewport = page.viewportSize()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeGreaterThan((viewport?.width ?? 0) - 40)
  expect(box?.width ?? 0).toBeGreaterThan(150)

  // End session
  await page.getByTestId("session-stop-btn").click()
  await expect(page.getByTestId("session-status")).toContainText("Idle")

  // Switch to History tab and inspect persisted session
  await page.getByTestId("tab-history").click()
  await expect(page.getByTestId("history-view")).toBeVisible()
  const firstRow = page.getByTestId("history-session-row").first()
  await expect(firstRow).toContainText("openai/gpt-realtime-2.1")
  await firstRow.click()
  await expect(page.getByTestId("history-view")).toContainText("Echo: Hello browser e2e")
})
