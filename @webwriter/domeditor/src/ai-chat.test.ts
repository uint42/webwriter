// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {aiProtocol, streamAIChat, type AIChatRequest, type AIStreamEvent} from "./ai-chat"
import {createAIProvider, type AIProviderConfig, type AIProviderPreset} from "./ai-provider"

const sse = (events: unknown[], named = false) => new Response(new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder()
    for(const event of events) {
      const data = typeof event === "string" ? event : JSON.stringify(event)
      const type = named && event && typeof event === "object" && "type" in event ? `event: ${(event as {type: string}).type}\n` : ""
      // Split each event across two chunks to exercise buffering.
      const text = `${type}data: ${data}\n\n`
      controller.enqueue(encoder.encode(text.slice(0, 5)))
      controller.enqueue(encoder.encode(text.slice(5)))
    }
    controller.close()
  },
}), {headers: {"content-type": "text/event-stream"}})

const provider = (preset: AIProviderPreset): AIProviderConfig => ({...createAIProvider(preset), id: preset})

async function run(preset: AIProviderPreset, events: unknown[], request: Partial<AIChatRequest> = {}) {
  const received: AIStreamEvent[] = []
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => sse(events, preset === "claude"))
  const result = await streamAIChat({
    provider: provider(preset), apiKey: "key", fetch: fetch as unknown as typeof globalThis.fetch, model: "m", system: "sys",
    turns: [{role: "user", text: "Hi", attachments: []}], signal: new AbortController().signal,
    onEvent: event => received.push(event), ...request,
  })
  const text = received.flatMap(event => event.type === "text" ? [event.delta] : []).join("")
  const reasoning = received.flatMap(event => event.type === "reasoning" ? [event.delta] : []).join("")
  return {result, received, text, reasoning, fetch, body: JSON.parse(fetch.mock.calls[0][1].body as string)}
}

describe("aiProtocol", () => {
  it("speaks each hosted provider's native protocol", () => {
    expect(aiProtocol(provider("openai"))).toBe("openai-responses")
    expect(aiProtocol(provider("xai"))).toBe("openai-responses")
    expect(aiProtocol(provider("claude"))).toBe("anthropic-messages")
    expect(aiProtocol(provider("gemini"))).toBe("gemini")
    expect(aiProtocol(provider("deepseek"))).toBe("chat-completions")
    expect(aiProtocol({...provider("openai"), baseUrl: "http://localhost:9000/v1"})).toBe("chat-completions")
    expect(aiProtocol({...provider("claude"), managed: "backend"})).toBe("chat-completions")
  })
})

describe("streamAIChat", () => {
  it("reads OpenAI reasoning summaries and keeps the output items for the next turn", async () => {
    const reasoningItem = {type: "reasoning", id: "rs_1", encrypted_content: "enc", summary: []}
    const {text, reasoning, result, body} = await run("openai", [
      {type: "response.output_item.added", item: {type: "reasoning"}},
      {type: "response.reasoning_summary_part.added"},
      {type: "response.reasoning_summary_text.delta", delta: "**Plan**"},
      {type: "response.output_item.done", item: reasoningItem},
      {type: "response.output_text.delta", delta: "Hel"},
      {type: "response.output_text.delta", delta: "lo"},
      {type: "response.completed", response: {usage: {input_tokens: 3, output_tokens: 2}}},
    ], {effort: "high", model: "gpt-6.2-sol"})
    expect(text).toBe("Hello")
    expect(reasoning).toBe("**Plan**")
    expect(result.native).toEqual([reasoningItem])
    expect(body.reasoning).toEqual({effort: "high", summary: "auto"})
    expect(body.store).toBe(false)
  })

  it("streams Claude's summarized thinking and keeps the signed blocks", async () => {
    const {text, reasoning, result, body} = await run("claude", [
      {type: "message_start", message: {usage: {input_tokens: 5}}},
      {type: "content_block_start", index: 0, content_block: {type: "thinking", thinking: ""}},
      {type: "content_block_delta", index: 0, delta: {type: "thinking_delta", thinking: "Considering"}},
      {type: "content_block_delta", index: 0, delta: {type: "signature_delta", signature: "sig"}},
      {type: "content_block_stop", index: 0},
      {type: "content_block_start", index: 1, content_block: {type: "text", text: ""}},
      {type: "content_block_delta", index: 1, delta: {type: "text_delta", text: "Answer"}},
      {type: "message_delta", delta: {stop_reason: "end_turn"}, usage: {output_tokens: 4}},
      {type: "message_stop"},
    ], {effort: "low"})
    expect(text).toBe("Answer")
    expect(reasoning).toBe("Considering")
    expect(result.native).toEqual([{type: "thinking", thinking: "Considering", signature: "sig"}, {type: "text", text: "Answer"}])
    expect(body.thinking).toEqual({type: "adaptive", display: "summarized"})
    expect(body.output_config).toEqual({effort: "low"})
    expect(body.cache_control).toEqual({type: "ephemeral"})
  })

  it("reads Gemini thought parts as summaries", async () => {
    const {text, reasoning, fetch, body} = await run("gemini", [
      {candidates: [{content: {parts: [{text: "Thinking about it", thought: true}]}}]},
      {candidates: [{content: {parts: [{text: "Hi "}]}}]},
      {candidates: [{content: {parts: [{text: "there", thoughtSignature: "s"}]}, finishReason: "STOP"}]},
    ], {effort: "low", model: "gemini-4-neon"})
    expect(reasoning).toBe("Thinking about it")
    expect(text).toBe("Hi there")
    expect(fetch.mock.calls[0][0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse")
    expect(body.generationConfig.thinkingConfig).toEqual({includeThoughts: true, thinkingLevel: "LOW"})
  })

  it("reads DeepSeek's raw reasoning", async () => {
    const {text, reasoning, body} = await run("deepseek", [
      {choices: [{delta: {reasoning_content: "Let me think"}}]},
      {choices: [{delta: {content: "Done"}, finish_reason: "stop"}]},
      "[DONE]",
    ], {effort: "none"})
    expect(reasoning).toBe("Let me think")
    expect(text).toBe("Done")
    expect(body.thinking).toEqual({type: "disabled"})
  })

  it("splits <think> tags from local servers' content", async () => {
    const {text, reasoning} = await run("lm-studio", [
      {choices: [{delta: {content: "<thi"}}]},
      {choices: [{delta: {content: "nk>Hmm</th"}}]},
      {choices: [{delta: {content: "ink>\n\nAnswer"}}]},
    ])
    expect(reasoning).toBe("Hmm")
    expect(text).toBe("Answer")
  })

  it("reads OpenRouter reasoning details without doubling them", async () => {
    const {reasoning, result} = await run("openrouter", [
      {choices: [{delta: {reasoning: "Step", reasoning_details: [{type: "reasoning.text", text: "Step", index: 0}]}}]},
      {choices: [{delta: {reasoning: " two", reasoning_details: [{type: "reasoning.text", text: " two", index: 0}]}}]},
      {choices: [{delta: {content: "Ok"}}]},
    ])
    expect(reasoning).toBe("Step two")
    expect(result.native).toEqual({reasoning_details: [{type: "reasoning.text", text: "Step two", index: 0}]})
  })

  it("reports a provider's error message without the key", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({error: {message: "Invalid key: sk-test-123"}}), {status: 401}))
    await expect(streamAIChat({
      provider: provider("deepseek"), apiKey: "sk-test-123", fetch: fetch as unknown as typeof globalThis.fetch, model: "m", system: "",
      turns: [], signal: new AbortController().signal, onEvent: () => {},
    })).rejects.toThrow(/Invalid key: \[redacted\].*API key/)
  })
})
