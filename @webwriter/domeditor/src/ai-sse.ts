import {AIProviderError} from "./ai-chat-types"

export type ServerSentEvent = {event: string, data: string}

/** Reads a server-sent event stream: named events, multi-line data, comments and both line endings. */
export async function* readServerSentEvents(response: Response, signal?: AbortSignal): AsyncGenerator<ServerSentEvent> {
  const reader = response.body?.getReader()
  if(!reader) throw new AIProviderError("The provider returned an empty response")
  const decoder = new TextDecoder()
  let buffer = ""
  let event = ""
  let data: string[] = []
  const abort = () => void reader.cancel().catch(() => {})
  signal?.addEventListener("abort", abort, {once: true})
  try {
    while(true) {
      signal?.throwIfAborted()
      const {value, done} = await reader.read()
      buffer += decoder.decode(value, {stream: !done})
      let newline: number
      while((newline = buffer.search(/\r\n|\r|\n/)) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + (buffer.startsWith("\r\n", newline) ? 2 : 1))
        if(line === "") {
          if(data.length) yield {event: event || "message", data: data.join("\n")}
          event = ""
          data = []
          continue
        }
        if(line.startsWith(":")) continue
        const colon = line.indexOf(":")
        const field = colon < 0 ? line : line.slice(0, colon)
        const content = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "")
        if(field === "event") event = content
        else if(field === "data") data.push(content)
      }
      if(done) {
        if(buffer.trim() && buffer.startsWith("data:")) data.push(buffer.slice(5).replace(/^ /, ""))
        if(data.length) yield {event: event || "message", data: data.join("\n")}
        return
      }
    }
  }
  finally {
    signal?.removeEventListener("abort", abort)
    reader.releaseLock()
  }
}

/** The JSON of an event, or nothing for `[DONE]` and malformed data. */
export function eventJSON(event: ServerSentEvent): Record<string, any> | null {
  if(event.data === "[DONE]") return null
  try {
    const value = JSON.parse(event.data)
    return value && typeof value === "object" ? value : null
  }
  catch {
    return null
  }
}
