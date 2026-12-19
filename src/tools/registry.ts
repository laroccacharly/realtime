import { Array, DateTime, Effect, Number, Random, Result, Schema } from "effect"

import {
  DEFAULT_DICE_COUNT,
  DEFAULT_DICE_SIDES,
  MAX_DICE_COUNT,
  MAX_DICE_SIDES,
  MIN_DICE_SIDES,
} from "../constants.ts"
import { ToolExecutionError } from "../errors.ts"
import { evaluateExpression } from "./calculator.ts"

export interface RealtimeFunctionTool {
  readonly type: "function"
  readonly name: string
  readonly description: string
  readonly parameters: {
    readonly type: "object"
    readonly properties: Readonly<Record<string, Schema.Json>>
    readonly required?: ReadonlyArray<string>
  }
}

export const DEMO_TOOLS: ReadonlyArray<RealtimeFunctionTool> = [
  {
    type: "function",
    name: "get_current_time",
    description: "Get the current date and time, optionally formatted for an IANA timezone.",
    parameters: {
      type: "object",
      properties: {
        timezone: {
          type: "string",
          description: "Optional IANA timezone such as UTC, America/New_York, or Europe/Paris.",
        },
      },
    },
  },
  {
    type: "function",
    name: "roll_dice",
    description: "Roll one or more polyhedral dice and return each roll and their sum.",
    parameters: {
      type: "object",
      properties: {
        sides: {
          type: "integer",
          description: "Number of sides per die (2 to 1000, default 6).",
        },
        count: {
          type: "integer",
          description: "Number of dice to roll (1 to 20, default 1).",
        },
      },
    },
  },
  {
    type: "function",
    name: "calculate",
    description:
      "Evaluate an arithmetic expression supporting +, -, *, /, %, ^, parentheses, sqrt, abs, round, floor, ceil, min, max, pi, and e.",
    parameters: {
      type: "object",
      properties: {
        expression: {
          type: "string",
          description: "Arithmetic expression to evaluate, e.g. '(14.5 * 3) + sqrt(16)'.",
        },
      },
      required: ["expression"],
    },
  },
]

const TimeArgs = Schema.Struct({
  timezone: Schema.optionalKey(Schema.String),
})

const DiceArgs = Schema.Struct({
  sides: Schema.optionalKey(Schema.Int),
  count: Schema.optionalKey(Schema.Int),
})

const CalculateArgs = Schema.Struct({
  expression: Schema.String,
})

const TimeOutputJson = Schema.fromJsonString(
  Schema.Struct({
    iso: Schema.String,
    formatted: Schema.String,
    timezone: Schema.String,
  }),
)

const DiceOutputJson = Schema.fromJsonString(
  Schema.Struct({
    sides: Schema.Int,
    count: Schema.Int,
    rolls: Schema.Array(Schema.Int),
    total: Schema.Int,
  }),
)

const CalculateOutputJson = Schema.fromJsonString(
  Schema.Struct({
    expression: Schema.String,
    result: Schema.Finite,
  }),
)

const nonEmptyJson = (raw: string): string => {
  if (raw === "") return "{}"
  return raw
}

const decodeJsonArgs = <S extends Schema.Codec<any, any, never, never>>(
  schema: S,
  raw: string,
  tool: string,
): Effect.Effect<S["Type"], ToolExecutionError> =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(nonEmptyJson(raw)).pipe(
    Effect.mapError(
      (error) =>
        new ToolExecutionError({
          tool,
          message: `Invalid arguments for ${tool}: ${error.message}`,
        }),
    ),
  )

export const formatTimeForMillis = (
  millis: number,
  timezone?: string,
): Result.Result<
  { readonly iso: string; readonly formatted: string; readonly timezone: string },
  string
> => {
  const instant = DateTime.makeUnsafe(millis)
  const resolvedTimezone = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  try {
    const formatted = DateTime.formatIntl(instant, new Intl.DateTimeFormat("en-US", {
      timeZone: resolvedTimezone,
      dateStyle: "full",
      timeStyle: "long",
    }))
    return Result.succeed({
      iso: DateTime.formatIso(instant),
      formatted,
      timezone: resolvedTimezone,
    })
  } catch {
    return Result.fail(`Invalid timezone: ${resolvedTimezone}`)
  }
}

export const normalizeDiceParams = (
  sides?: number,
  count?: number,
): Result.Result<{ readonly sides: number; readonly count: number }, string> => {
  const resolvedSides = sides ?? DEFAULT_DICE_SIDES
  const resolvedCount = count ?? DEFAULT_DICE_COUNT
  if (!Number.between({ minimum: MIN_DICE_SIDES, maximum: MAX_DICE_SIDES })(resolvedSides)) {
    return Result.fail(`sides must be between ${MIN_DICE_SIDES} and ${MAX_DICE_SIDES}`)
  }
  if (!Number.between({ minimum: 1, maximum: MAX_DICE_COUNT })(resolvedCount)) {
    return Result.fail(`count must be between 1 and ${MAX_DICE_COUNT}`)
  }
  return Result.succeed({ sides: resolvedSides, count: resolvedCount })
}

export const executeDemoTool = Effect.fn("tools.executeDemoTool")(function* (
  name: string,
  argumentsJson: string,
): Effect.fn.Return<string, ToolExecutionError> {
  if (name === "get_current_time") {
    const args = yield* decodeJsonArgs(TimeArgs, argumentsJson, name)
    const now = yield* DateTime.now
    const formatted = formatTimeForMillis(DateTime.toEpochMillis(now), args.timezone)
    if (Result.isFailure(formatted)) {
      return yield* new ToolExecutionError({ tool: name, message: formatted.failure })
    }
    return yield* Schema.encodeEffect(TimeOutputJson)(formatted.success).pipe(Effect.orDie)
  }

  if (name === "roll_dice") {
    const args = yield* decodeJsonArgs(DiceArgs, argumentsJson, name)
    const params = normalizeDiceParams(args.sides, args.count)
    if (Result.isFailure(params)) {
      return yield* new ToolExecutionError({ tool: name, message: params.failure })
    }
    const indices = Array.makeBy(params.success.count, (index) => index)
    const rolls = yield* Effect.forEach(
      indices,
      () => Random.nextIntBetween(1, params.success.sides + 1),
      { concurrency: 1 },
    )
    const total = Number.sumAll(rolls)
    return yield* Schema.encodeEffect(DiceOutputJson)({
      sides: params.success.sides,
      count: params.success.count,
      rolls,
      total,
    }).pipe(Effect.orDie)
  }

  if (name === "calculate") {
    const args = yield* decodeJsonArgs(CalculateArgs, argumentsJson, name)
    const evaluated = evaluateExpression(args.expression)
    if (Result.isFailure(evaluated)) {
      return yield* new ToolExecutionError({ tool: name, message: evaluated.failure })
    }
    return yield* Schema.encodeEffect(CalculateOutputJson)({
      expression: args.expression,
      result: evaluated.success,
    }).pipe(Effect.orDie)
  }

  return yield* new ToolExecutionError({ tool: name, message: `Unknown tool: ${name}` })
})
