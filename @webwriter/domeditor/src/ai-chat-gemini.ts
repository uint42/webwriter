/**
 * Gemini's native API (not its OpenAI-compatible layer, which hides thought summaries). Each
 * answer's parts, thought signatures included, go back as they came so that Gemini keeps its reasoning.
 */
import {AIProviderError, type AIChatRequest, type AIChatResult} from "./ai-chat-types"
import {providerRequest, userText} from "./ai-chat-http"
import {eventJSON, readServerSentEvents} from "./ai-sse"

type Part = Record<string, any>

/** Older configurations point at the OpenAI-compatible layer below the native API. */
const nativeBase = (baseUrl: string) => baseUrl.replace(/\/+$/, "").replace(/\/openai$/, "")

function contents(request: AIChatRequest) {
  const result: {role: "user" | "model", parts: Part[]}[] = []
  for(const turn of request.turns) {
    let role: "user" | "model", parts: Part[]
    if(turn.role === "user") {
      role = "user"
      parts = turn.attachments.filter(attachment => attachment.kind !== "text")
        .map(attachment => ({inlineData: {mimeType: attachment.mimeType, data: attachment.data}}))
      const text = userText(turn.text, turn.attachments)
      if(text) parts.push({text})
    }
    else {
      role = "model"
      const native = turn.native
      parts = native?.protocol === "gemini" && native.providerId === request.provider.id && native.model === request.model && Array.isArray(native.data)
        ? native.data as Part[] : turn.text ? [{text: turn.text}] : []
    }
    if(!parts.length) continue
    const previous = result.at(-1)
    if(previous?.role === role) previous.parts.push(...parts)
    else result.push({role, parts})
  }
  return result
}

/** Merges streamed text pieces of the same kind; parts with a signature stay separate, as Gemini asks. */
function appendPart(parts: Part[], part: Part) {
  const previous = parts.at(-1)
  const plain = (candidate: Part) => typeof candidate.text === "string" && Object.keys(candidate).every(key => key === "text" || key === "thought")
  if(previous && plain(previous) && plain(part) && Boolean(previous.thought) === Boolean(part.thought)) previous.text += part.text
  else parts.push({...part})
}

export async function streamGemini(request: AIChatRequest): Promise<AIChatResult> {
  const {provider, model, effort, signal, onEvent} = request
  const thinkingConfig: Record<string, unknown> = {includeThoughts: true}
  // Gemini 2.5 and older take a token budget instead of a level.
  if(effort && !/gemini-(?:1|2)\./.test(model)) thinkingConfig.thinkingLevel = effort === "xhigh" ? "XHIGH" : effort.toUpperCase()
  const body = {
    systemInstruction: {parts: [{text: request.system}]},
    contents: contents(request),
    generationConfig: {thinkingConfig},
  }
  const apiKey = request.apiKey
  if(!apiKey && provider.auth !== "none" && !provider.managed) {
    throw new AIProviderError(`${provider.name} has no API key, or it is locked. Open AI settings to enter or unlock it.`)
  }
  const base = provider.managed && provider.inferenceUrl ? provider.inferenceUrl : nativeBase(provider.baseUrl)
  const response = await providerRequest(`${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST",
    // Gemini's CORS preflight accepts only these two headers.
    headers: {"Content-Type": "application/json", ...apiKey ? {"x-goog-api-key": apiKey} : {}},
    body: JSON.stringify(body),
    signal,
    apiKey,
  }, request.fetch)

  const parts: Part[] = []
  let stopReason: string | undefined
  let thinking = false
  for await (const event of readServerSentEvents(response, signal)) {
    const data = eventJSON(event)
    if(!data) continue
    if(data.error) throw new AIProviderError(data.error.message ?? "Gemini reported an error")
    if(data.promptFeedback?.blockReason) throw new AIProviderError(`Gemini blocked the request (${data.promptFeedback.blockReason}).`)
    const candidate = data.candidates?.[0]
    for(const part of candidate?.content?.parts ?? []) {
      if(part.thought) {
        if(!thinking) {
          thinking = true
          onEvent({type: "thinking"})
        }
        if(part.text) onEvent({type: "reasoning", delta: part.text, display: "summary"})
      }
      else if(typeof part.text === "string" && part.text) onEvent({type: "text", delta: part.text})
      appendPart(parts, part)
    }
    const finish = candidate?.finishReason
    if(finish && finish !== "STOP") stopReason = finish.toLowerCase()
    const usage = data.usageMetadata
    if(usage) onEvent({type: "usage", usage: {
      input: usage.promptTokenCount, cached: usage.cachedContentTokenCount,
      output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), reasoning: usage.thoughtsTokenCount,
    }})
  }
  return {native: parts.filter(part => !(part.text === "" && !part.thoughtSignature)), stopReason}
}

/** Gemini's own model list, without models that cannot chat. */
export async function listGeminiModels(baseUrl: string, apiKey: string | undefined, signal?: AbortSignal, fetcher?: typeof globalThis.fetch) {
  const models: string[] = []
  let pageToken = ""
  do {
    const url = `${nativeBase(baseUrl)}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
    const response = await providerRequest(url, {headers: apiKey ? {"x-goog-api-key": apiKey} : {}, signal, apiKey}, fetcher)
    const page = await response.json() as {models?: {name?: string, supportedGenerationMethods?: string[]}[], nextPageToken?: string}
    for(const model of page.models ?? []) {
      if(model.name && model.supportedGenerationMethods?.includes("generateContent")) models.push(model.name.replace(/^models\//, ""))
    }
    pageToken = page.nextPageToken ?? ""
  } while(pageToken)
  return models
}
