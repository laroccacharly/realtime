import { Array, Context, Effect, Layer, Number, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

import {
  DEFAULT_SESSION_LIMIT,
  type SessionDetail,
  type SessionErrorRecord,
  SessionNotFoundError,
  SessionSettings,
  type SessionSummary,
  SessionUsage,
  type ToolCallRecord,
  ToolCallStatus,
  type TranscriptItem,
  TranscriptRole,
  TranscriptStatus,
} from "#shared"

const SettingsJson = Schema.fromJsonString(SessionSettings)
const UsageJson = Schema.fromJsonString(SessionUsage)

const encodeSettings = Schema.encodeSync(SettingsJson)
const decodeSettings = Schema.decodeUnknownEffect(SettingsJson)
const encodeUsage = Schema.encodeSync(UsageJson)
const decodeUsage = Schema.decodeUnknownEffect(UsageJson)

const SessionRow = Schema.Struct({
  id: Schema.String,
  model: Schema.String,
  settings_json: Schema.String,
  started_at: Schema.String,
  ended_at: Schema.OptionFromNullOr(Schema.String),
  close_code: Schema.OptionFromNullOr(Schema.Int),
  close_reason: Schema.OptionFromNullOr(Schema.String),
  usage_json: Schema.String,
  transcript_count: Schema.Int,
  tool_call_count: Schema.Int,
  error_count: Schema.Int,
})
type SessionRow = typeof SessionRow.Type

const TranscriptRow = Schema.Struct({
  id: Schema.String,
  role: TranscriptRole,
  content: Schema.String,
  status: TranscriptStatus,
  image_attached: Schema.Int,
  created_at: Schema.String,
})

const ToolCallRow = Schema.Struct({
  call_id: Schema.String,
  name: Schema.String,
  arguments_json: Schema.String,
  output_json: Schema.OptionFromNullOr(Schema.String),
  status: ToolCallStatus,
  created_at: Schema.String,
  completed_at: Schema.OptionFromNullOr(Schema.String),
})

const ErrorRow = Schema.Struct({
  code: Schema.OptionFromNullOr(Schema.String),
  message: Schema.String,
  param: Schema.OptionFromNullOr(Schema.String),
  fatal: Schema.Int,
  retryable: Schema.OptionFromNullOr(Schema.Int),
  created_at: Schema.String,
})

const decodeSessionRow = Effect.fn("SessionStore.decodeSessionRow")(function* (
  row: SessionRow,
): Effect.fn.Return<SessionSummary, Schema.SchemaError> {
  const settings = yield* decodeSettings(row.settings_json)
  const usage = yield* decodeUsage(row.usage_json)
  return {
    id: row.id,
    model: row.model,
    settings,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    closeCode: row.close_code,
    closeReason: row.close_reason,
    usage,
    transcriptCount: row.transcript_count,
    toolCallCount: row.tool_call_count,
    errorCount: row.error_count,
  }
})

const mapTranscriptRow = (row: typeof TranscriptRow.Type): TranscriptItem => ({
  id: row.id,
  role: row.role,
  text: row.content,
  status: row.status,
  imageAttached: row.image_attached === 1,
  createdAt: row.created_at,
})

const mapToolCallRow = (row: typeof ToolCallRow.Type): ToolCallRecord => ({
  callId: row.call_id,
  name: row.name,
  argumentsJson: row.arguments_json,
  outputJson: row.output_json,
  status: row.status,
  createdAt: row.created_at,
  completedAt: row.completed_at,
})

const mapErrorRow = (row: typeof ErrorRow.Type): SessionErrorRecord => ({
  code: row.code,
  message: row.message,
  param: row.param,
  fatal: row.fatal === 1,
  retryable: Option.map(row.retryable, (value) => value === 1),
  createdAt: row.created_at,
})

const toSqlBool = (value: boolean): number => {
  if (value) return 1
  return 0
}

export interface CreateSessionInput {
  readonly id: string
  readonly settings: SessionSettings
  readonly startedAt: string
  readonly usage: SessionUsage
}

export interface FinishSessionInput {
  readonly id: string
  readonly endedAt: string
  readonly closeCode: number
  readonly closeReason: string
  readonly usage: SessionUsage
}

export interface SessionStoreShape {
  readonly createSession: (input: CreateSessionInput) => Effect.Effect<void>
  readonly updateSettings: (id: string, settings: SessionSettings) => Effect.Effect<void>
  readonly updateUsage: (id: string, usage: SessionUsage) => Effect.Effect<void>
  readonly finishSession: (input: FinishSessionInput) => Effect.Effect<void>
  readonly upsertTranscript: (
    sessionId: string,
    seq: number,
    item: TranscriptItem,
  ) => Effect.Effect<void>
  readonly upsertToolCall: (sessionId: string, call: ToolCallRecord) => Effect.Effect<void>
  readonly recordError: (sessionId: string, error: SessionErrorRecord) => Effect.Effect<void>
  readonly listSessions: (limit?: number) => Effect.Effect<ReadonlyArray<SessionSummary>>
  readonly getSession: (id: string) => Effect.Effect<SessionDetail, SessionNotFoundError>
}

export class SessionStore extends Context.Service<SessionStore, SessionStoreShape>()(
  "realtime/db/sessions/SessionStore",
) {
  static readonly layer: Layer.Layer<SessionStore, never, SqlClient.SqlClient> = Layer.effect(
    SessionStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const createSession = Effect.fn("SessionStore.createSession")(function* (
        input: CreateSessionInput,
      ): Effect.fn.Return<void> {
        yield* sql`
          INSERT INTO sessions (id, model, settings_json, started_at, usage_json)
          VALUES (
            ${input.id},
            ${input.settings.model},
            ${encodeSettings(input.settings)},
            ${input.startedAt},
            ${encodeUsage(input.usage)}
          )
        `.pipe(Effect.orDie)
      })

      const updateSettings = Effect.fn("SessionStore.updateSettings")(function* (
        id: string,
        settings: SessionSettings,
      ): Effect.fn.Return<void> {
        yield* sql`
          UPDATE sessions
          SET model = ${settings.model}, settings_json = ${encodeSettings(settings)}
          WHERE id = ${id}
        `.pipe(Effect.orDie)
      })

      const updateUsage = Effect.fn("SessionStore.updateUsage")(function* (
        id: string,
        usage: SessionUsage,
      ): Effect.fn.Return<void> {
        yield* sql`
          UPDATE sessions
          SET usage_json = ${encodeUsage(usage)}
          WHERE id = ${id}
        `.pipe(Effect.orDie)
      })

      const finishSession = Effect.fn("SessionStore.finishSession")(function* (
        input: FinishSessionInput,
      ): Effect.fn.Return<void> {
        yield* sql`
          UPDATE sessions
          SET
            ended_at = ${input.endedAt},
            close_code = ${input.closeCode},
            close_reason = ${input.closeReason},
            usage_json = ${encodeUsage(input.usage)}
          WHERE id = ${input.id}
        `.pipe(Effect.orDie)
      })

      const upsertTranscript = Effect.fn("SessionStore.upsertTranscript")(function* (
        sessionId: string,
        seq: number,
        item: TranscriptItem,
      ): Effect.fn.Return<void> {
        const imageAttached = toSqlBool(item.imageAttached)
        yield* sql`
          INSERT INTO transcript_items (session_id, id, seq, role, content, status, image_attached, created_at)
          VALUES (${sessionId}, ${item.id}, ${seq}, ${item.role}, ${item.text}, ${item.status}, ${imageAttached}, ${item.createdAt})
          ON CONFLICT (session_id, id) DO UPDATE SET
            content = excluded.content,
            status = excluded.status,
            image_attached = excluded.image_attached
        `.pipe(Effect.orDie)
      })

      const upsertToolCall = Effect.fn("SessionStore.upsertToolCall")(function* (
        sessionId: string,
        call: ToolCallRecord,
      ): Effect.fn.Return<void> {
        const outputJson = Option.getOrNull(call.outputJson)
        const completedAt = Option.getOrNull(call.completedAt)
        yield* sql`
          INSERT INTO tool_calls (session_id, call_id, name, arguments_json, output_json, status, created_at, completed_at)
          VALUES (${sessionId}, ${call.callId}, ${call.name}, ${call.argumentsJson}, ${outputJson}, ${call.status}, ${call.createdAt}, ${completedAt})
          ON CONFLICT (session_id, call_id) DO UPDATE SET
            arguments_json = excluded.arguments_json,
            output_json = excluded.output_json,
            status = excluded.status,
            completed_at = excluded.completed_at
        `.pipe(Effect.orDie)
      })

      const recordError = Effect.fn("SessionStore.recordError")(function* (
        sessionId: string,
        error: SessionErrorRecord,
      ): Effect.fn.Return<void> {
        const code = Option.getOrNull(error.code)
        const param = Option.getOrNull(error.param)
        const fatal = toSqlBool(error.fatal)
        const retryable = error.retryable.pipe(Option.map(toSqlBool), Option.getOrNull)
        yield* sql`
          INSERT INTO session_errors (session_id, code, message, param, fatal, retryable, created_at)
          VALUES (${sessionId}, ${code}, ${error.message}, ${param}, ${fatal}, ${retryable}, ${error.createdAt})
        `.pipe(Effect.orDie)
      })

      const listSessions = Effect.fn("SessionStore.listSessions")(
        function* (limit = DEFAULT_SESSION_LIMIT) {
          const safeLimit = Number.clamp(Math.floor(limit), { minimum: 1, maximum: 200 })
          const rows = yield* sql`
            SELECT
              s.id,
              s.model,
              s.settings_json,
              s.started_at,
              s.ended_at,
              s.close_code,
              s.close_reason,
              s.usage_json,
              (SELECT COUNT(*) FROM transcript_items t WHERE t.session_id = s.id) AS transcript_count,
              (SELECT COUNT(*) FROM tool_calls tc WHERE tc.session_id = s.id) AS tool_call_count,
              (SELECT COUNT(*) FROM session_errors e WHERE e.session_id = s.id) AS error_count
            FROM sessions s
            ORDER BY s.started_at DESC, s.rowid DESC
            LIMIT ${safeLimit}
          `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(SessionRow))))

          return yield* Effect.forEach(rows, decodeSessionRow, { concurrency: 1 })
        },
        Effect.orDie,
      )

      const getSession = Effect.fn("SessionStore.getSession")(function* (
        id: string,
      ): Effect.fn.Return<SessionDetail, SessionNotFoundError> {
          const rows = yield* sql`
            SELECT
              s.id,
              s.model,
              s.settings_json,
              s.started_at,
              s.ended_at,
              s.close_code,
              s.close_reason,
              s.usage_json,
              (SELECT COUNT(*) FROM transcript_items t WHERE t.session_id = s.id) AS transcript_count,
              (SELECT COUNT(*) FROM tool_calls tc WHERE tc.session_id = s.id) AS tool_call_count,
              (SELECT COUNT(*) FROM session_errors e WHERE e.session_id = s.id) AS error_count
            FROM sessions s
            WHERE s.id = ${id}
          `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(SessionRow))), Effect.orDie)

          const row = rows[0]
          if (row === undefined) {
            return yield* new SessionNotFoundError({ id, message: `Session not found: ${id}` })
          }

          const session = yield* decodeSessionRow(row).pipe(Effect.orDie)
          const transcripts = yield* sql`
            SELECT id, role, content, status, image_attached, created_at
            FROM transcript_items
            WHERE session_id = ${id}
            ORDER BY seq ASC
          `.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(TranscriptRow))),
            Effect.map(Array.map(mapTranscriptRow)),
            Effect.orDie,
          )

          const toolCalls = yield* sql`
            SELECT call_id, name, arguments_json, output_json, status, created_at, completed_at
            FROM tool_calls
            WHERE session_id = ${id}
            ORDER BY created_at ASC, rowid ASC
          `.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ToolCallRow))),
            Effect.map(Array.map(mapToolCallRow)),
            Effect.orDie,
          )

          const errors = yield* sql`
            SELECT code, message, param, fatal, retryable, created_at
            FROM session_errors
            WHERE session_id = ${id}
            ORDER BY id ASC
          `.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ErrorRow))),
            Effect.map(Array.map(mapErrorRow)),
            Effect.orDie,
          )

          return { session, transcripts, toolCalls, errors }
        },
      )

      return SessionStore.of({
        createSession,
        updateSettings,
        updateUsage,
        finishSession,
        upsertTranscript,
        upsertToolCall,
        recordError,
        listSessions,
        getSession,
      })
    }),
  )
}
