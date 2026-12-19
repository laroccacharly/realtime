import type { TranscriptItem } from "./model.ts"

// A voice turn has no text until the model transcribes it, and most models never do.
export const transcriptText = (item: TranscriptItem): string => {
  if (item.text !== "") return item.text
  if (item.role === "user") return "🎤 Voice turn"
  return "…"
}
