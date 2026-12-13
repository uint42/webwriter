/**
 * Streams a chat answer from any configured provider, each in its own best protocol, as one
 * provider-neutral stream of reasoning and text (ai-chat-types.ts).
 */
import type {AIChatRequest, AIChatResult, AIProtocol} from "./ai-chat-types"
import {AIProviderError} from "./ai-chat-types"
import {streamAnthropic} from "./ai-chat-anthropic"
import {streamChatCompletions} from "./ai-chat-completions"
import {listGeminiModels, streamGemini} from "./ai-chat-gemini"
import {authHeaders, endpointURL, providerRequest} from "./ai-chat-http"
import {streamResponses} from "./ai-chat-responses"
import {ANTHROPIC_VERSION, AI_PROVIDER_PRESETS, type AIProviderConfig} from "./ai-provider"

export * from "./ai-chat-types"

const sameOrigin = (url: string, preset: keyof typeof AI_PROVIDER_PRESETS) => {
  try { return new URL(url).origin === new URL(AI_PROVIDER_PRESETS[preset].baseUrl).origin }
  catch { return false }
}

/** The protocol a provider is spoken to in. A managed provider's cloud service forwards chat completions only. */
export function aiProtocol(provider: AIProviderConfig): AIProtocol {
  if(provider.managed) return "chat-completions"
  if(provider.preset === "openai" && sameOrigin(provider.baseUrl, "openai")) return "openai-responses"
  if(provider.preset === "xai" && sameOrigin(provider.baseUrl, "xai")) return "openai-responses"
  if(provider.preset === "claude" && sameOrigin(provider.baseUrl, "claude")) return "anthropic-messages"
  if(provider.preset === "gemini" && sameOrigin(provider.baseUrl, "gemini")) return "gemini"
  return "chat-completions"
}

const streams: Record<AIProtocol, (request: AIChatRequest) => Promise<AIChatResult>> = {
  "openai-responses": streamResponses,
  "anthropic-messages": streamAnthropic,
  "gemini": streamGemini,
  "chat-completions": streamChatCompletions,
}

export function streamAIChat(request: AIChatRequest): Promise<AIChatResult> {
  return streams[aiProtocol(request.provider)](request)
}

/** The base instructions of WebWriter's chat; a provider's custom instructions follow them. */
export function aiChatSystemPrompt(provider: AIProviderConfig) {
  const today = new Date().toISOString().slice(0, 10)
  return [
    "You are the AI assistant built into WebWriter, an authoring tool for interactive, accessible learning resources on the web.",
    "Help authors plan, write and improve learning materials. Answer in the language of the user's message.",
    "Format answers in Markdown. Write math in LaTeX between $…$ (inline) or $$…$$ (display). Give code in fenced blocks with a language.",
    `Today is ${today}.`,
    provider.customInstructions?.trim() ? `Additional instructions from the author:\n${provider.customInstructions.trim()}` : "",
  ].filter(Boolean).join("\n\n")
}

/** The models a provider lists, for settings. */
export async function listAIModels(provider: AIProviderConfig, apiKey?: string, signal?: AbortSignal, fetcher?: typeof globalThis.fetch): Promise<string[]> {
  const protocol = aiProtocol(provider)
  if(protocol === "gemini") return listGeminiModels(provider.baseUrl, apiKey, signal, fetcher)
  const headers: Record<string, string> = {...authHeaders(provider, apiKey)}
  if(protocol === "anthropic-messages") Object.assign(headers, {"anthropic-version": ANTHROPIC_VERSION, "anthropic-dangerous-direct-browser-access": "true"})
  const models: string[] = []
  let after = ""
  do {
    const path = protocol === "anthropic-messages" ? `models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ""}` : "models"
    const response = await providerRequest(endpointURL(provider, path), {headers, signal, apiKey}, fetcher)
    const page = await response.json() as {data?: {id?: unknown}[], models?: {id?: unknown, name?: unknown}[], has_more?: boolean, last_id?: string}
    const entries = page.data ?? page.models ?? (Array.isArray(page) ? page as {id?: unknown}[] : [])
    for(const entry of entries) {
      const id = typeof entry.id === "string" ? entry.id : typeof (entry as {name?: unknown}).name === "string" ? (entry as {name: string}).name : ""
      if(id) models.push(id)
    }
    after = protocol === "anthropic-messages" && page.has_more && page.last_id ? page.last_id : ""
  } while(after)
  if(!models.length) throw new AIProviderError(`${provider.name} listed no models.`)
  return [...new Set(models)]
}

/** Names a chat after its first question, in a few words and the question's language. Resolves to
 * an empty string when the model gives nothing usable. */
export async function generateAIChatTitle(request: Omit<AIChatRequest, "system" | "turns" | "onEvent"> & {question: string, attachmentNames?: readonly string[]}) {
  const {question, attachmentNames = [], ...rest} = request
  const attached = attachmentNames.length ? `\n\n[Attached: ${attachmentNames.join(", ")}]` : ""
  let text = ""
  await streamAIChat({
    ...rest,
    system: "You name chats. Reply with only a short title of 2 to 6 words for a chat that starts with the user's message. "
      + "Write it in the language of the message. No quotes, no Markdown, no final period. Do not answer the message.",
    turns: [{role: "user", text: `${question.slice(0, 2000)}${attached}`, attachments: []}],
    onEvent: event => { if(event.type === "text") text += event.delta },
  })
  return text.trim().split("\n")[0]
    .replace(/^(?:title|titel)\s*:\s*/i, "")
    .replace(/^[#*_"'“”„«»\s]+|[*_"'“”„«»\s.]+$/g, "")
    .slice(0, 80)
}
