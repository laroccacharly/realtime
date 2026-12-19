import { Array, Number, Option, Result, String } from "effect"

type Token =
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "ident"; readonly value: string }
  | { readonly type: "op"; readonly value: string }
  | { readonly type: "lparen" }
  | { readonly type: "rparen" }
  | { readonly type: "comma" }

const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9"
const isAlpha = (ch: string): boolean =>
  (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_"
const isSpace = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\n" || ch === "\r"
const isOperator = (ch: string): boolean =>
  ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%" || ch === "^"

const readNumberToken = (
  input: string,
  start: number,
): Result.Result<readonly [Token, number], string> => {
  let end = start
  let seenDot = false
  while (end < input.length) {
    const ch = input[end]
    if (ch === undefined) break
    if (ch === "." && seenDot) return Result.fail("Invalid number literal")
    if (ch === ".") {
      seenDot = true
      end += 1
      continue
    }
    if (!isDigit(ch)) break
    end += 1
  }
  const raw = String.slice(start, end)(input)
  const value = globalThis.Number(raw)
  if (!globalThis.Number.isFinite(value)) return Result.fail(`Invalid number: ${raw}`)
  return Result.succeed([{ type: "number", value }, end] as const)
}

const readIdentToken = (input: string, start: number): readonly [Token, number] => {
  let end = start
  while (end < input.length) {
    const ch = input[end]
    if (ch === undefined || (!isAlpha(ch) && !isDigit(ch))) break
    end += 1
  }
  const value = String.toLowerCase(String.slice(start, end)(input))
  return [{ type: "ident", value }, end] as const
}

const punctuationToken = (ch: string): Option.Option<Token> => {
  if (ch === "(") return Option.some({ type: "lparen" })
  if (ch === ")") return Option.some({ type: "rparen" })
  if (ch === ",") return Option.some({ type: "comma" })
  if (isOperator(ch)) return Option.some({ type: "op", value: ch })
  return Option.none()
}

const nextTokenAt = (
  input: string,
  index: number,
): Result.Result<readonly [Token, number], string> => {
  const ch = input[index]
  if (ch === undefined) return Result.fail("Unexpected end of expression")
  if (isDigit(ch) || ch === ".") return readNumberToken(input, index)
  if (isAlpha(ch)) return Result.succeed(readIdentToken(input, index))
  const punct = punctuationToken(ch)
  if (Option.isSome(punct)) return Result.succeed([punct.value, index + 1] as const)
  return Result.fail(`Unexpected character: ${ch}`)
}

const tokenize = (input: string): Result.Result<ReadonlyArray<Token>, string> => {
  const tokens: Token[] = []
  let index = 0
  while (index < input.length) {
    const ch = input[index]
    if (ch === undefined) break
    if (isSpace(ch)) {
      index += 1
      continue
    }
    const parsed = nextTokenAt(input, index)
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
    tokens.push(parsed.success[0])
    index = parsed.success[1]
  }
  return Result.succeed(tokens)
}

const applyFunction = (name: string, args: ReadonlyArray<number>): Result.Result<number, string> => {
  const first = args[0]
  if (first === undefined) return Result.fail(`Function ${name} requires at least one argument`)
  if (name === "sqrt") {
    if (first < 0) return Result.fail("sqrt of negative number")
    return Result.succeed(Math.sqrt(first))
  }
  if (name === "abs") return Result.succeed(Math.abs(first))
  if (name === "round") return Result.succeed(Math.round(first))
  if (name === "floor") return Result.succeed(Math.floor(first))
  if (name === "ceil") return Result.succeed(Math.ceil(first))
  if (name === "min" && Array.isReadonlyArrayNonEmpty(args)) {
    return Result.succeed(Array.min(args, Number.Order))
  }
  if (name === "max" && Array.isReadonlyArrayNonEmpty(args)) {
    return Result.succeed(Array.max(args, Number.Order))
  }
  return Result.fail(`Unknown function: ${name}`)
}

const evalConstant = (name: string): Result.Result<number, string> => {
  if (name === "pi") return Result.succeed(Math.PI)
  if (name === "e") return Result.succeed(Math.E)
  return Result.fail(`Unknown identifier: ${name}`)
}

const applyMulOp = (op: string, left: number, right: number): Result.Result<number, string> => {
  if (op === "*") return Result.succeed(left * right)
  if (op === "/") {
    if (right === 0) return Result.fail("Division by zero")
    return Result.succeed(left / right)
  }
  if (right === 0) return Result.fail("Modulo by zero")
  return Result.succeed(left % right)
}

export const evaluateExpression = (input: string): Result.Result<number, string> => {
  const tokenized = tokenize(input)
  if (Result.isFailure(tokenized)) return Result.fail(tokenized.failure)
  const tokens = tokenized.success
  if (tokens.length === 0) return Result.fail("Empty expression")

  let pos = 0
  const peek = () => tokens[pos]
  const consume = () => {
    const token = tokens[pos]
    pos += 1
    return token
  }

  const parseArgList = (): Result.Result<ReadonlyArray<number>, string> => {
    const args: number[] = []
    if (peek()?.type === "rparen") return Result.succeed(args)
    while (true) {
      const arg = parseExpression()
      if (Result.isFailure(arg)) return Result.fail(arg.failure)
      args.push(arg.success)
      if (peek()?.type !== "comma") break
      consume()
    }
    return Result.succeed(args)
  }

  const parseFunctionCall = (name: string): Result.Result<number, string> => {
    consume()
    const args = parseArgList()
    if (Result.isFailure(args)) return Result.fail(args.failure)
    const closing = consume()
    if (closing?.type !== "rparen") return Result.fail(`Missing ')' after ${name}(...)`)
    return applyFunction(name, args.success)
  }

  const parsePrimary = (): Result.Result<number, string> => {
    const token = consume()
    if (token === undefined) return Result.fail("Unexpected end of expression")
    if (token.type === "number") return Result.succeed(token.value)
    if (token.type === "lparen") {
      const inner = parseExpression()
      if (Result.isFailure(inner)) return inner
      if (consume()?.type !== "rparen") return Result.fail("Missing closing parenthesis")
      return inner
    }
    if (token.type === "ident") {
      if (peek()?.type === "lparen") return parseFunctionCall(token.value)
      return evalConstant(token.value)
    }
    return Result.fail("Unexpected token")
  }

  const parseUnary = (): Result.Result<number, string> => {
    const next = peek()
    if (next?.type !== "op" || (next.value !== "+" && next.value !== "-")) {
      return parsePrimary()
    }
    consume()
    const value = parseUnary()
    if (Result.isFailure(value)) return value
    if (next.value === "-") return Result.succeed(-value.success)
    return value
  }

  const parsePower = (): Result.Result<number, string> => {
    const base = parseUnary()
    if (Result.isFailure(base)) return base
    const next = peek()
    if (next?.type !== "op" || next.value !== "^") return base
    consume()
    const exponent = parsePower()
    if (Result.isFailure(exponent)) return exponent
    return Result.succeed(base.success ** exponent.success)
  }

  const parseTerm = (): Result.Result<number, string> => {
    const initial = parsePower()
    if (Result.isFailure(initial)) return initial
    let acc = initial.success
    while (true) {
      const next = peek()
      if (next?.type !== "op" || (next.value !== "*" && next.value !== "/" && next.value !== "%")) {
        break
      }
      consume()
      const right = parsePower()
      if (Result.isFailure(right)) return right
      const applied = applyMulOp(next.value, acc, right.success)
      if (Result.isFailure(applied)) return applied
      acc = applied.success
    }
    return Result.succeed(acc)
  }

  const parseExpression = (): Result.Result<number, string> => {
    const initial = parseTerm()
    if (Result.isFailure(initial)) return initial
    let acc = initial.success
    while (true) {
      const next = peek()
      if (next?.type !== "op" || (next.value !== "+" && next.value !== "-")) break
      consume()
      const right = parseTerm()
      if (Result.isFailure(right)) return right
      if (next.value === "+") {
        acc += right.success
      } else {
        acc -= right.success
      }
    }
    return Result.succeed(acc)
  }

  const evaluated = parseExpression()
  if (Result.isFailure(evaluated)) return evaluated
  if (pos !== tokens.length) return Result.fail("Unexpected trailing tokens")
  if (!globalThis.Number.isFinite(evaluated.success)) return Result.fail("Result is not finite")
  return Result.succeed(Number.round(evaluated.success, 12))
}
