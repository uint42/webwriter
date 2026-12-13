/**
 * Chat completions, for providers without a better native protocol: DeepSeek, Mistral, OpenRouter,
 * local servers (Ollama, LM Studio) and custom or managed endpoints. Each sends reasoning its own
 * way (`reasoning_content`, `reasoning`, `reasoning_details`, typed thinking parts, `<think>` tags),
 * and all of them are read here.
 */
import {AIProviderError, type AIChatRequest, type AIChatResult, type AIStreamEvent} from "./ai-chat-types"
import {authHeaders, dataURL, endpointURL, providerRequest, userText} from "./ai-chat-http"
import type {AIProviderConfig} from "./ai-provider"
import {eventJSON, readServerSentEvents} from "./ai-sse"

type Dialect = "openrouter" | "deepseek" | "mistral" | "generic"

const dialect = (provider: AIProviderConfig): Dialect => {
  if(provider.managed) return "generic"
  const host = (() => { try { return new URL(provider.baseUrl).hostname } catch { return "" } })()
  if(provider.preset === "openrouter" || host === "openrouter.ai") return "openrouter"
  if(provider.preset === "deepseek" || host === "api.deepseek.com") return "deepseek"
  if(provider.preset === "mistral" || host === "api.mistral.ai") return "mistral"
  return "generic"
}

type NativeData = {reasoning_details?: unknown[], content?: unknown[]}

function messages(request: AIChatRequest, kind: Dialect) {
  const result: Record<string, unknown>[] = [{role: "system", content: request.system}]
  for(const turn of request.turns) {
    if(turn.role === "user") {
      const text = userText(turn.text, turn.attachments)
      const files = turn.attachments.filter(attachment => attachment.kind !== "text")
      if(!files.length) {
        result.push({role: "user", content: text})
        continue
      }
      const content: unknown[] = files.map(attachment => attachment.kind === "pdf"
        ? {type: "file", file: {filename: attachment.name, file_data: dataURL(attachment)}}
        // Mistral takes the image URL as a plain string.
        : {type: "image_url", image_url: kind === "mistral" ? dataURL(attachment) : {url: dataURL(attachment)}})
      if(text) content.push({type: "text", text})
      result.push({role: "user", content})
      continue
    }
    const native = turn.native
    const data = native?.protocol === "chat-completions" && native.providerId === request.provider.id && native.model === request.model
      ? native.data as NativeData : undefined
    // Mistral wants its thinking parts back; OpenRouter its reasoning details. DeepSeek ignores old reasoning.
    if(kind === "mistral" && data?.content?.length) result.push({role: "assistant", content: data.content})
    else if(turn.text || data?.reasoning_details) result.push({role: "assistant", content: turn.text,
      ...kind === "openrouter" && data?.reasoning_details?.length ? {reasoning_details: data.reasoning_details} : {}})
  }
  return result
}

/** Splits `<think>…</think>` out of streamed content, for servers that leave reasoning in the text. */
class ThinkTagSplitter {
  private buffer = ""
  private inside = false
  private started = false

  constructor(private readonly emit: (event: AIStreamEvent) => void) {}

  push(text: string) {
    this.buffer += text
    while(this.buffer) {
      if(!this.started) {
        const trimmed = this.buffer.trimStart()
        if(!trimmed) return
        // Reasoning tags only ever open the answer.
        if("<think>".startsWith(trimmed) && trimmed.length < 7) return
        this.started = true
        if(trimmed.startsWith("<think>")) {
          this.inside = true
          this.buffer = trimmed.slice(7)
          this.emit({type: "thinking"})
          continue
        }
      }
      if(!this.inside) {
        this.emit({type: "text", delta: this.buffer})
        this.buffer = ""
        return
      }
      const end = this.buffer.indexOf("</think>")
      if(end >= 0) {
        if(end) this.emit({type: "reasoning", delta: this.buffer.slice(0, end), display: "raw"})
        this.buffer = this.buffer.slice(end + 8).replace(/^\s+/, "")
        this.inside = false
        continue
      }
      // Hold back what could be the start of the closing tag.
      const keep = [...Array(8).keys()].reverse().find(length => length && "</think>".startsWith(this.buffer.slice(-length))) ?? 0
      const ready = this.buffer.slice(0, this.buffer.length - keep)
      if(ready) this.emit({type: "reasoning", delta: ready, display: "raw"})
      this.buffer = this.buffer.slice(ready.length)
      return
    }
  }

  flush() {
    if(this.buffer) this.emit(this.inside ? {type: "reasoning", delta: this.buffer, display: "raw"} : {type: "text", delta: this.buffer})
    this.buffer = ""
  }
}

function reasoningParameters(kind: Dialect, effort: AIChatRequest["effort"]): Record<string, unknown> {
  if(!effort) return {}
  if(kind === "openrouter") return {reasoning: {effort}}
  if(kind === "deepseek") return effort === "none" ? {thinking: {type: "disabled"}} : {thinking: {type: "enabled"}, reasoning_effort: effort}
  return {reasoning_effort: effort}
}

export async function streamChatCompletions(request: AIChatRequest): Promise<AIChatResult> {
  const {provider, model, effort, signal, onEvent} = request
  const kind = dialect(provider)
  const body = {
    model,
    messages: messages(request, kind),
    stream: true,
    ...reasoningParameters(kind, effort),
    ...kind === "openrouter" ? {usage: {include: true}} : {},
  }
  const response = await providerRequest(endpointURL(provider, "chat/completions"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(provider, request.apiKey),
      ...kind === "openrouter" ? {"HTTP-Referer": globalThis.location?.origin ?? "https://webwriter.app", "X-OpenRouter-Title": "WebWriter"} : {},
    },
    body: JSON.stringify(body),
    signal,
    apiKey: request.apiKey,
  }, request.fetch)

  const details: Record<string, any>[] = []
  const mistralThinking: string[] = []
  let text = ""
  let thinking = false
  let stopReason: string | undefined
  const emit = (event: AIStreamEvent) => {
    if(event.type === "reasoning" && !thinking) {
      thinking = true
      onEvent({type: "thinking"})
    }
    if(event.type === "thinking") {
      if(thinking) return
      thinking = true
    }
    if(event.type === "text") text += event.delta
    onEvent(event)
  }
  const splitter = new ThinkTagSplitter(emit)
  for await (const event of readServerSentEvents(response, signal)) {
    const data = eventJSON(event)
    if(!data) continue
    if(data.error) throw new AIProviderError(data.error.message ?? String(data.error))
    const choice = data.choices?.[0]
    const delta = choice?.delta ?? {}
    // OpenRouter sends each piece twice, as `reasoning` and as a typed detail; the details say which kind it is.
    if(Array.isArray(delta.reasoning_details) && delta.reasoning_details.length) {
      for(const detail of delta.reasoning_details) {
        const index = typeof detail.index === "number" ? detail.index : details.length
        const known = details[index]
        if(known) for(const key of ["text", "summary", "data", "signature"]) {
          if(typeof detail[key] === "string") known[key] = (known[key] ?? "") + detail[key]
        }
        else details[index] = {...detail}
        if(detail.type === "reasoning.summary" && detail.summary) emit({type: "reasoning", delta: detail.summary, display: "summary"})
        else if(detail.type === "reasoning.text" && detail.text) emit({type: "reasoning", delta: detail.text, display: "raw"})
        else if(detail.type === "reasoning.encrypted") emit({type: "thinking"})
      }
    }
    else {
      const reasoning = delta.reasoning_content ?? delta.reasoning
      if(typeof reasoning === "string" && reasoning) emit({type: "reasoning", delta: reasoning, display: "raw"})
    }
    if(typeof delta.content === "string" && delta.content) splitter.push(delta.content)
    // Mistral streams content as typed parts while it reasons.
    else if(Array.isArray(delta.content)) for(const part of delta.content) {
      if(part?.type === "thinking") {
        const pieces = Array.isArray(part.thinking) ? part.thinking.map((piece: {text?: string}) => piece.text ?? "").join("") : ""
        mistralThinking.push(pieces)
        if(pieces) emit({type: "reasoning", delta: pieces, display: "raw"})
        else emit({type: "thinking"})
      }
      else if(typeof part?.text === "string" && part.text) splitter.push(part.text)
    }
    if(choice?.finish_reason && choice.finish_reason !== "stop") stopReason = choice.finish_reason
    if(choice?.finish_reason === "error") throw new AIProviderError("The provider stopped with an error")
    const usage = data.usage
    if(usage) onEvent({type: "usage", usage: {
      input: usage.prompt_tokens, output: usage.completion_tokens,
      cached: usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens,
      reasoning: usage.completion_tokens_details?.reasoning_tokens,
    }})
  }
  splitter.flush()
  const native: NativeData = {
    ...details.length ? {reasoning_details: details.filter(Boolean)} : {},
    ...mistralThinking.length ? {content: [{type: "thinking", thinking: [{type: "text", text: mistralThinking.join("")}]}, {type: "text", text}]} : {},
  }
  return {native: Object.keys(native).length ? native : undefined, stopReason}
}
