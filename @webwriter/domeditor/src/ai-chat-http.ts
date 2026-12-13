import {AIProviderError, type AIChatAttachment} from "./ai-chat-types"
import type {AIProviderConfig} from "./ai-provider"

const errorMessage = (body: string) => {
  try {
    let value = JSON.parse(body) as any
    // Gemini wraps some errors in a one-element array.
    if(Array.isArray(value)) value = value[0]
    const error = value?.error ?? value
    const message = typeof error === "string" ? error : error?.message ?? value?.message ?? value?.detail
    if(typeof message === "string" && message.trim()) return message.trim()
  }
  catch { /* Not JSON. */ }
  return body.trim().slice(0, 400)
}

const statusHint = (status: number) =>
  status === 401 || status === 403 ? "Check the API key in AI settings."
  : status === 404 ? "The model or endpoint was not found."
  : status === 429 ? "The provider is rate limiting requests. Wait a moment and try again."
  : status >= 500 ? "The provider is having problems. Try again later."
  : ""

/** Sends a request to a provider and returns the response, or throws its error message (never the key). */
export async function providerRequest(url: string, init: RequestInit & {apiKey?: string}, fetcher: typeof globalThis.fetch = globalThis.fetch) {
  const {apiKey, ...request} = init
  let response: Response
  try {
    response = await fetcher(url, {...request, cache: "no-store", credentials: "omit"})
  }
  catch(error) {
    if(init.signal?.aborted) throw error
    throw new AIProviderError(`Could not reach the provider. Check the endpoint and your connection${
      /localhost|127\.0\.0\.1/.test(url) ? ", and that the local server allows requests from this page (CORS)" : ""}.`)
  }
  if(response.ok) return response
  let body = ""
  try { body = await response.text() }
  catch { /* The message stays generic. */ }
  let message = errorMessage(body) || `${response.status} ${response.statusText}`.trim()
  if(apiKey) message = message.replaceAll(apiKey, "[redacted]")
  const hint = statusHint(response.status)
  throw new AIProviderError(hint && !message.includes(hint) ? `${message} ${hint}` : message, response.status)
}

/** Authentication headers by the provider's configured scheme; a managed provider's fetch adds its own. */
export function authHeaders(provider: AIProviderConfig, apiKey?: string): Record<string, string> {
  if(provider.managed === "backend" || provider.auth === "none") return {}
  if(!apiKey) throw new AIProviderError(`${provider.name} has no API key, or it is locked. Open AI settings to enter or unlock it.`)
  return provider.auth === "bearer" ? {Authorization: `Bearer ${apiKey}`} : {[provider.auth]: apiKey}
}

export const endpointURL = (provider: AIProviderConfig, path: string) => {
  const base = provider.managed === "backend" && provider.inferenceUrl ? provider.inferenceUrl : provider.baseUrl
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`
}

export const dataURL = (attachment: AIChatAttachment) => `data:${attachment.mimeType};base64,${attachment.data}`

/** Text files go to every provider inline, as part of the message. */
export const textAttachmentBlock = (attachment: AIChatAttachment) =>
  `<attachment name="${attachment.name.replaceAll("\"", "'")}">\n${attachment.data}\n</attachment>`

/** The user's text with their text files, which every provider reads as text. */
export function userText(text: string, attachments: readonly AIChatAttachment[]) {
  const files = attachments.filter(attachment => attachment.kind === "text").map(textAttachmentBlock)
  return [...files, text].filter(Boolean).join("\n\n")
}
