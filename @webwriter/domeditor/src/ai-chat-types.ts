import type {AIEffort, AIProviderConfig} from "./ai-provider"
import type {AIReasoningDisplay} from "./ai-models"

/** A file the user attached to a message. Images and PDFs carry base64 data, text files their text. */
export type AIChatAttachment = {
  id: string
  name: string
  mimeType: string
  size: number
  kind: "image" | "pdf" | "text"
  data: string
}

/** The wire protocol a provider is spoken to in. */
export type AIProtocol = "openai-responses" | "anthropic-messages" | "gemini" | "chat-completions"

/** What a provider needs back on the next request to continue from an answer (signed or encrypted
 * reasoning, typed content parts), in its own format. Only replayed to the provider and model that produced it. */
export type AINativeTurn = {protocol: AIProtocol, providerId: string, model: string, data: unknown}

export type AIChatTurn =
  | {role: "user", text: string, attachments: readonly AIChatAttachment[]}
  | {role: "assistant", text: string, native?: AINativeTurn}

export type AIUsage = {input?: number, output?: number, cached?: number, reasoning?: number}

export type AIStreamEvent =
  /** The model started reasoning; nothing readable may follow. */
  | {type: "thinking"}
  /** A new reasoning section (an OpenAI summary part, an Anthropic thinking block) starts. */
  | {type: "reasoning-section"}
  | {type: "reasoning", delta: string, display: Exclude<AIReasoningDisplay, "hidden">}
  | {type: "text", delta: string}
  | {type: "usage", usage: AIUsage}

export type AIChatRequest = {
  provider: AIProviderConfig
  apiKey?: string
  /** A managed provider's fetch through the cloud service (AIProviderStore.fetchFor). */
  fetch?: typeof globalThis.fetch
  model: string
  effort?: AIEffort
  system: string
  turns: readonly AIChatTurn[]
  signal: AbortSignal
  onEvent: (event: AIStreamEvent) => void
}

export type AIChatResult = {
  native?: unknown
  /** Why the model stopped, when it was not a normal end of its answer (length, refusal, safety). */
  stopReason?: string
}

export class AIProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "AIProviderError"
  }
}
