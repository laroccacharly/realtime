import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { Array, Config, Effect, Exit, FileSystem, Path, Scope, Stream, String } from "effect"
import { testRegistry } from "effect-lib/portless/testing"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { AUDIO_SAMPLE_RATE, SERVICE_NAME } from "#shared"
import { type FakeOpenRouter, startFakeOpenRouter } from "../helpers/fake-openrouter.ts"
import { runTest } from "../helpers/run.ts"

const CLI_ENTRY = new URL("../../src/cli/index.ts", import.meta.url).pathname

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

const runCliToEnd = Effect.fn("test.runCliToEnd")(
  function* (
    args: ReadonlyArray<string>,
    env: Readonly<Record<string, string>>,
  ): Effect.fn.Return<CliRun, never, ChildProcessSpawner.ChildProcessSpawner | Scope.Scope> {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner
      .spawn(ChildProcess.make("bun", [CLI_ENTRY, ...args], { env, extendEnv: true, stdin: "ignore" }))
      .pipe(Effect.orDie)
    const [stdout, stderr, code] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText, Stream.mkString),
        handle.stderr.pipe(Stream.decodeText, Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.orDie)
    return { code, stdout, stderr }
  },
  Effect.scoped,
)

describe("realtime CLI commands", () => {
  let fake: FakeOpenRouter
  let sandboxDir: string
  let env: Record<string, string>
  let cleanupScope: Scope.Closeable
  let serverUrl: string

  beforeAll(() =>
    runTest(
      Effect.gen(function* () {
        fake = startFakeOpenRouter()
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const scope = yield* Scope.make()
        const dir = yield* fs
          .makeTempDirectoryScoped({ prefix: "realtime-cli-test-" })
          .pipe(Scope.provide(scope))
        const binDir = path.join(dir, "bin")
        const homeDir = path.join(dir, "realtime-home")
        const portless = testRegistry(path.join(dir, "portless"))
        const inheritedPath = yield* Config.String("PATH").pipe(Config.withDefault(""), Effect.orDie)

        yield* fs.makeDirectory(binDir, { recursive: true })
        yield* fs.makeDirectory(homeDir, { recursive: true })

        const writeFakeTool = (name: string, body: string) =>
          fs
            .writeFileString(path.join(binDir, name), `#!/bin/sh\n${body}\n`)
            .pipe(Effect.andThen(fs.chmod(path.join(binDir, name), 0o755)))

        yield* writeFakeTool(
          "pw-record",
          `echo "$*" >> "$REALTIME_PW_RECORD_ARGS"; while :; do printf '\\x00\\x10\\x00\\xf0%.0s' $(seq 600); sleep 0.05; done`,
        )
        yield* writeFakeTool("pw-play", `cat >> "$REALTIME_PW_PLAY_OUT"`)
        yield* writeFakeTool("xdg-open", `echo "$*" >> "$REALTIME_OPENED_URLS"`)

        const childEnv: Record<string, string> = {
          PATH: `${binDir}:${inheritedPath}`,
          REALTIME_HOME: homeDir,
          REALTIME_SERVER_URL: "",
          REALTIME_PORT: "0",
          REALTIME_OPENROUTER_URL: fake.origin,
          OPENROUTER_API_KEY: "sk-cli-test",
          REALTIME_PW_RECORD_ARGS: path.join(dir, "pw-record.args"),
          REALTIME_PW_PLAY_OUT: path.join(dir, "pw-play.pcm"),
          REALTIME_OPENED_URLS: path.join(dir, "opened.urls"),
          ...portless.env,
        }

        yield* spawner
          .spawn(
            ChildProcess.make("bun", [CLI_ENTRY, "serve", "--skip-ui-build"], {
              env: childEnv,
              extendEnv: true,
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
            }),
          )
          .pipe(Scope.provide(scope))

        const discovered = yield* portless.waitForService(SERVICE_NAME)
        sandboxDir = dir
        env = childEnv
        cleanupScope = scope
        serverUrl = discovered
      }),
    ),
  )

  afterAll(() =>
    runTest(
      Effect.gen(function* () {
        yield* Scope.close(cleanupScope, Exit.void)
        yield* Effect.promise(() => fake.close())
      }),
    ),
  )

  it("runs models, open --print, say --out, and sessions ls/show against the portless server", () =>
    runTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const wavPath = `${sandboxDir}/reply.wav`
        const modelsRun = yield* runCliToEnd(["models"], env)
        const openRun = yield* runCliToEnd(["open", "--print"], env)
        const sayRun = yield* runCliToEnd(["say", "Hello CLI", "--out", wavPath], env)
        const lsRun = yield* runCliToEnd(["sessions", "ls"], env)
        const firstLine = String.split(String.trim(lsRun.stdout), "\n")[0] ?? ""
        const sessionId = String.split(firstLine, "\t")[0] ?? ""
        const showRun = yield* runCliToEnd(["sessions", "show", sessionId], env)
        const wavBytes = yield* fs.readFile(wavPath)

        expect(modelsRun.code).toBe(0)
        expect(modelsRun.stdout).toContain("openai/gpt-realtime-2.1")
        expect(modelsRun.stdout).not.toContain("openai/gpt-live-1")
        expect(modelsRun.stdout).not.toContain("elevenlabs/scribe-v2-realtime")

        expect(openRun.code).toBe(0)
        expect(String.trim(openRun.stdout)).toBe(serverUrl)

        expect(sayRun.code).toBe(0)
        expect(sayRun.stdout).toContain("Echo: Hello CLI")
        expect(wavBytes.byteLength).toBeGreaterThan(44)
        const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, 44)
        expect(view.getUint32(24, true)).toBe(AUDIO_SAMPLE_RATE)

        expect(lsRun.code).toBe(0)
        expect(sessionId.length).toBeGreaterThan(10)
        expect(showRun.code).toBe(0)
        expect(showRun.stdout).toContain("Echo: Hello CLI")
      }),
    ))

  it("runs talk with fake pw-record and passes --mic target through", () =>
    runTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const framesBefore = fake.frames.length
        const handle = yield* spawner.spawn(
          ChildProcess.make("bun", [CLI_ENTRY, "talk", "--mic", "fake-usb-mic"], {
            env,
            extendEnv: true,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
        )
        yield* Effect.sleep("600 millis")
        yield* handle.kill().pipe(Effect.ignore)

        const recordArgs = yield* fs.readFileString(env["REALTIME_PW_RECORD_ARGS"] ?? "")
        expect(recordArgs).toContain("--target fake-usb-mic")
        expect(recordArgs).toContain("--rate 24000")

        const audioFrames = Array.filter(
          Array.drop(fake.frames, framesBefore),
          (frame) => frame.json["type"] === "input_audio_buffer.append",
        )
        expect(audioFrames.length).toBeGreaterThan(0)
      }),
    ))
})
