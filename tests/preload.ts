import { afterAll } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const scratch = mkdtempSync(join(tmpdir(), "realtime-test-home-"))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
process.env["REALTIME_HOME"] = scratch
