/**
 * The Responses API, spoken by OpenAI and xAI. It is the only way to see OpenAI's reasoning
 * summaries, and xAI deprecated chat completions in its favour. Nothing is stored at the provider
 * (`store: false`), so each answer's encrypted reasoning travels with the conversation and goes
 * back with the next request.
 */
import {AIProviderError, type AIChatRequest, type AIChatResult, type AIChatTurn} from "./ai-chat-types"
import {authHeaders, dataURL, endpointURL, providerRequest, userText} from "./ai-chat-http"
import {aiModelInfo} from "./ai-models"
import {eventJSON, readServerSentEvents} from "./ai-sse"

type Item = Record<string, unknown>

function input(request: AIChatRequest) {
  const items: unknown[] = []
  for(const turn of request.turns) {
    if(turn.role === "user") {
      const content: Item[] = []
      for(const attachment of turn.attachments) {
        if(attachment.kind === "image") content.push({type: "input_image", image_url: dataURL(attachment)})
        else if(attachment.kind === "pdf") content.push({type: "input_file", filename: attachment.name, file_data: dataURL(attachment)})
      }
      content.push({type: "input_text", text: userText(turn.text, turn.attachments)})
      items.push({role: "user", content})
      continue
    }
    const native = replayable(turn, request)
    if(native) items.push(...native)
    else if(turn.text) items.push({role: "assistant", content: [{type: "output_text", text: turn.text}]})
  }
  return items
}

/** An answer's own output items (with its encrypted reasoning), when the same provider and model continue. */
function replayable(turn: Extract<AIChatTurn, {role: "assistant"}>, request: AIChatRequest): Item[] | null {
  const native = turn.native
  if(native?.protocol !== "openai-responses" || native.providerId !== request.provider.id || native.model !== request.model
    || !Array.isArray(native.data)) return null
  // Without stored responses, message IDs refer to nothing; the content is what matters.
  return (native.data as Item[]).map(item => {
    if(item.type !== "message") return item
    const {id: _id, status: _status, ...rest} = item
    return rest
  })
}

export async function streamResponses(request: AIChatRequest): Promise<AIChatResult> {
  const {provider, model, effort, signal, onEvent} = request
  const info = aiModelInfo(provider.preset, model)
  const body: Record<string, unknown> = {
    model,
    instructions: request.system,
    input: input(request),
    store: false,
    stream: true,
    include: ["reasoning.encrypted_content"],
  }
  if(effort || info.reasoning === "summary") {
    body.reasoning = {
      ...effort ? {effort} : {},
      ...info.reasoning === "summary" && effort !== "none" ? {summary: "auto"} : {},
    }
  }
  const response = await providerRequest(endpointURL(provider, "responses"), {
    method: "POST",
    headers: {"Content-Type": "application/json", ...authHeaders(provider, request.apiKey)},
    body: JSON.stringify(body),
    signal,
    apiKey: request.apiKey,
  }, request.fetch)

  const output: Item[] = []
  let stopReason: string | undefined
  for await (const event of readServerSentEvents(response, signal)) {
    const data = eventJSON(event)
    if(!data) continue
    const type = String(data.type ?? event.event)
    switch(type) {
      case "response.output_item.added":
        if(data.item?.type === "reasoning") onEvent({type: "thinking"})
        break
      case "response.reasoning_summary_part.added":
        onEvent({type: "reasoning-section"})
        break
      case "response.reasoning_summary_text.delta":
        if(typeof data.delta === "string") onEvent({type: "reasoning", delta: data.delta, display: "summary"})
        break
      case "response.reasoning_text.delta":
        if(typeof data.delta === "string") onEvent({type: "reasoning", delta: data.delta, display: "raw"})
        break
      case "response.output_text.delta":
      case "response.refusal.delta":
        if(typeof data.delta === "string") onEvent({type: "text", delta: data.delta})
        break
      case "response.output_item.done":
        if(data.item && typeof data.item === "object") output.push(data.item)
        break
      case "response.incomplete":
        stopReason = data.response?.incomplete_details?.reason ?? "incomplete"
        // falls through
      case "response.completed": {
        const usage = data.response?.usage
        if(usage) onEvent({type: "usage", usage: {
          input: usage.input_tokens, output: usage.output_tokens,
          cached: usage.input_tokens_details?.cached_tokens, reasoning: usage.output_tokens_details?.reasoning_tokens,
        }})
        break
      }
      case "response.failed":
        throw new AIProviderError(data.response?.error?.message ?? "The provider could not complete the response")
      case "error":
        throw new AIProviderError(data.message ?? data.error?.message ?? "The provider reported an error")
    }
  }
  return {native: output, stopReason}
}
