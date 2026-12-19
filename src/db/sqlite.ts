import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun"
import { Array, Context, Effect, FileSystem, Layer, Option, Order, pipe, String } from "effect"
import { Reactivity } from "effect/reactivity"
import { Migrator, SqlClient } from "effect/sql"

import { Paths } from "../paths.ts"

const splitStatements = (sqlText: string): ReadonlyArray<string> =>
  pipe(
    String.split(sqlText, ";"),
    Array.map(String.trim),
    Array.filter((statement) => statement.length > 0),
  )

const parseMigrationFile = (fileName: string): Option.Option<readonly [number, string]> => {
  const match = /^(\d+)_(.+)\.sql$/.exec(fileName)
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return Option.none()
  }
  return Option.some([globalThis.Number.parseInt(match[1], 10), match[2]] as const)
}

const sqlMigrationsLoader: Migrator.Loader<FileSystem.FileSystem | Paths> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const paths = yield* Paths
  const entries = yield* fs.readDirectory(paths.migrationsDir).pipe(
    Effect.mapError(
      (cause) =>
        new Migrator.MigrationError({
          kind: "Failed",
          message: `Could not read migrations directory ${paths.migrationsDir}`,
          cause,
        }),
    ),
  )
  const files = pipe(entries, Array.filter(String.endsWith(".sql")), Array.sort(Order.String))
  return yield* Effect.forEach(
    files,
    (fileName) => {
      const parsed = parseMigrationFile(fileName)
      if (Option.isNone(parsed)) {
        return Effect.fail(
          new Migrator.MigrationError({
            kind: "Failed",
            message: `Invalid migration filename: ${fileName}`,
          }),
        )
      }
      const [id, name] = parsed.value
      const fullPath = paths.join(paths.migrationsDir, fileName)
      return fs.readFileString(fullPath).pipe(
        Effect.mapBoth({
          onFailure: (cause) =>
            new Migrator.MigrationError({
              kind: "Failed",
              message: `Could not read migration ${fileName}`,
              cause,
            }),
          onSuccess: (content): Migrator.ResolvedMigration => {
            const statements = splitStatements(content)
            const run = Effect.gen(function* () {
              const sql = yield* SqlClient.SqlClient
              yield* Effect.forEach(statements, (statement) => sql.unsafe(statement), {
                concurrency: 1,
                discard: true,
              })
            })
            return [id, name, Effect.succeed(run)]
          },
        }),
      )
    },
    { concurrency: 1 },
  )
})

const runMigrations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe("PRAGMA foreign_keys = ON")
  // WAL with NORMAL sync skips an fsync per write; transcript deltas are written while audio streams.
  yield* sql.unsafe("PRAGMA journal_mode = WAL")
  yield* sql.unsafe("PRAGMA synchronous = NORMAL")
  yield* SqliteMigrator.run({ loader: sqlMigrationsLoader })
})

const ensureParentDirectory = Effect.fn("db.ensureParentDirectory")(function* (
  filename: string,
): Effect.fn.Return<void, never, FileSystem.FileSystem | Paths> {
  if (filename === ":memory:") {
    return
  }
  const fs = yield* FileSystem.FileSystem
  const paths = yield* Paths
  yield* fs.makeDirectory(paths.dirname(filename), { recursive: true }).pipe(Effect.orDie)
})

const openMigratedSqlite = (filename: string) =>
  Layer.effectContext(
    Effect.gen(function* () {
      yield* ensureParentDirectory(filename)
      const client = yield* SqliteClient.make({ filename, create: true })
      yield* runMigrations.pipe(Effect.provideService(SqlClient.SqlClient, client))
      return Context.make(SqliteClient.SqliteClient, client).pipe(
        Context.add(SqlClient.SqlClient, client),
      )
    }),
  ).pipe(Layer.provide(Reactivity.layer))

export const makeDbLayer = (filename: string) => openMigratedSqlite(filename)

export const defaultDbLayer = Layer.effectContext(
  Effect.gen(function* () {
    const paths = yield* Paths
    yield* ensureParentDirectory(paths.dbPath)
    const client = yield* SqliteClient.make({ filename: paths.dbPath, create: true })
    yield* runMigrations.pipe(Effect.provideService(SqlClient.SqlClient, client))
    return Context.make(SqliteClient.SqliteClient, client).pipe(
      Context.add(SqlClient.SqlClient, client),
    )
  }),
).pipe(Layer.provide(Reactivity.layer))

export const memoryDbLayer = openMigratedSqlite(":memory:")
