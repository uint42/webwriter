/**
 * Claude's Messages API. Thinking is adaptive and shown as summaries; each answer's content
 * blocks, signed thinking included, go back unchanged so that Claude continues from its reasoning.
 * A top-level cache breakpoint caches the whole conversation as it grows.
 */
import {AIProviderError, type AIChatRequest, type AIChatResult} from "./ai-chat-types"
import {authHeaders, endpointURL, providerRequest, userText} from "./ai-chat-http"
import {ANTHROPIC_VERSION} from "./ai-provider"
import {eventJSON, readServerSentEvents} from "./ai-sse"

type Block = Record<string, any>
type Message = {role: "user" | "assistant", content: Block[]}

function messages(request: AIChatRequest) {
  const result: Message[] = []
  const push = (role: Message["role"], content: Block[]) => {
    if(!content.length) return
    const previous = result.at(-1)
    if(previous?.role === role) previous.content.push(...content)
    else result.push({role, content})
  }
  for(const turn of request.turns) {
    if(turn.role === "user") {
      const content: Block[] = []
      for(const attachment of turn.attachments) {
        const source = {type: "base64", media_type: attachment.mimeType, data: attachment.data}
        if(attachment.kind === "pdf") content.push({type: "document", title: attachment.name, source})
        else if(attachment.kind === "image") content.push({type: "image", source})
      }
      const text = userText(turn.text, turn.attachments)
      if(text) content.push({type: "text", text})
      push("user", content)
      continue
    }
    const native = turn.native
    // Signed thinking goes back to Claude even from another Claude model; the API drops what it cannot use.
    if(native?.protocol === "anthropic-messages" && native.providerId === request.provider.id && Array.isArray(native.data) && native.data.length) {
      push("assistant", native.data as Block[])
    }
    else if(turn.text) push("assistant", [{type: "text", text: turn.text}])
  }
  return result
}

/** Haiku 4.5 predates adaptive thinking and needs a token budget. */
const budgetThinking = (model: string) => /^claude-haiku-4-5/.test(model)

export async function streamAnthropic(request: AIChatRequest): Promise<AIChatResult> {
  const {provider, model, effort, signal, onEvent} = request
  const budget = budgetThinking(model)
  const body: Record<string, unknown> = {
    model,
    max_tokens: budget ? 16_000 : 32_000,
    stream: true,
    system: [{type: "text", text: request.system}],
    messages: messages(request),
    thinking: budget ? {type: "enabled", budget_tokens: 8_000} : {type: "adaptive", display: "summarized"},
    cache_control: {type: "ephemeral"},
    ...effort && !budget ? {output_config: {effort}} : {},
  }
  const response = await providerRequest(endpointURL(provider, "messages"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(provider, request.apiKey),
      ...provider.managed ? {} : {"anthropic-version": ANTHROPIC_VERSION, "anthropic-dangerous-direct-browser-access": "true"},
    },
    body: JSON.stringify(body),
    signal,
    apiKey: request.apiKey,
  }, request.fetch)

  const blocks: Block[] = []
  let stopReason: string | undefined
  for await (const event of readServerSentEvents(response, signal)) {
    const data = eventJSON(event)
    if(!data) continue
    switch(data.type) {
      case "content_block_start": {
        const block = {...data.content_block}
        blocks[data.index] = block
        if(block.type === "thinking" || block.type === "redacted_thinking") {
          onEvent({type: "thinking"})
          onEvent({type: "reasoning-section"})
          if(block.thinking) onEvent({type: "reasoning", delta: block.thinking, display: "summary"})
        }
        if(block.type === "text" && block.text) onEvent({type: "text", delta: block.text})
        break
      }
      case "content_block_delta": {
        const block = blocks[data.index]
        const delta = data.delta ?? {}
        if(!block) break
        if(delta.type === "thinking_delta" && typeof delta.thinking === "string") {
          block.thinking = (block.thinking ?? "") + delta.thinking
          if(delta.thinking) onEvent({type: "reasoning", delta: delta.thinking, display: "summary"})
        }
        else if(delta.type === "signature_delta") block.signature = (block.signature ?? "") + (delta.signature ?? "")
        else if(delta.type === "text_delta" && typeof delta.text === "string") {
          block.text = (block.text ?? "") + delta.text
          onEvent({type: "text", delta: delta.text})
        }
        break
      }
      case "message_start": {
        const usage = data.message?.usage
        if(usage) onEvent({type: "usage", usage: {input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), cached: usage.cache_read_input_tokens}})
        break
      }
      case "message_delta":
        if(data.delta?.stop_reason && data.delta.stop_reason !== "end_turn") stopReason = data.delta.stop_reason
        if(data.usage?.output_tokens) onEvent({type: "usage", usage: {output: data.usage.output_tokens}})
        break
      case "error":
        throw new AIProviderError(data.error?.message ?? "Claude reported an error")
    }
  }
  // Text blocks with citations or other fields go back as they came; empty ones would be refused.
  const content = blocks.filter(block => block && !(block.type === "text" && !block.text))
  return {native: content, stopReason}
}
