import { Option } from "effect"

import { AppElementMissingError } from "./errors.ts"

export const appRoot = (): HTMLElement => {
  const root = Option.fromNullishOr(document.getElementById("app"))
  if (Option.isNone(root)) {
    throw new AppElementMissingError()
  }
  return root.value
}
