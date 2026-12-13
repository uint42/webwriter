import {describe, expect, it, vi} from "vitest"
import {AIConversationStore, conversationTitle, type AIConversation} from "./ai-conversations"

const memoryStore = () => new AIConversationStore({indexedDB: null, mode: "persistent", channel: null})

const conversation = (id: string, documentKey: string, updatedAt: number, overrides: Partial<AIConversation> = {}): AIConversation => ({
  id, title: `Chat ${id}`, documentKey, createdAt: updatedAt, updatedAt,
  messages: [{id: `${id}-q`, role: "user", text: "Question", attachments: []}],
  ...overrides,
})

describe("AIConversationStore", () => {
  it("keeps attachment contents apart and restores them with the conversation", async () => {
    const store = memoryStore()
    const image = {id: "img", name: "a.png", mimeType: "image/png", size: 3, kind: "image" as const, data: "AAAA"}
    await store.save(conversation("a", "doc", 1, {messages: [{id: "q", role: "user", text: "Look", attachments: [image]}]}))

    const restored = await store.get("a")
    expect(restored?.messages[0]).toEqual({id: "q", role: "user", text: "Look", attachments: [image]})
    // Later saves keep the contents without writing them again.
    await store.save({...restored!, title: "Renamed"})
    expect((await store.get("a"))?.messages[0]).toMatchObject({attachments: [image]})
  })

  it("lists conversations with messages, newest first, and finds a document's latest", async () => {
    const store = memoryStore()
    await store.save(conversation("old", "doc", 1))
    await store.save(conversation("new", "doc", 3))
    await store.save(conversation("other", "elsewhere", 2))
    await store.save(conversation("empty", "doc", 4, {messages: []}))

    expect((await store.list()).map(item => item.id)).toEqual(["new", "other", "old"])
    expect((await store.latest("doc"))?.id).toBe("new")
    expect(await store.latest("missing")).toBeUndefined()
  })

  it("moves a document's conversations to its new ID and tells listeners at once", async () => {
    const store = memoryStore()
    await store.save(conversation("a", "draft:1", 1))
    await store.save(conversation("b", "kept", 2))
    const relinked = vi.fn()
    store.addEventListener("relink", event => relinked((event as CustomEvent).detail))

    await store.relink("draft:1", "file-7")
    expect(relinked).toHaveBeenCalledWith({from: "draft:1", to: "file-7"})
    expect((await store.get("a"))?.documentKey).toBe("file-7")
    expect((await store.get("b"))?.documentKey).toBe("kept")
  })

  it("deletes one or all conversations and reports a clear", async () => {
    const store = memoryStore()
    await store.save(conversation("a", "doc", 1))
    await store.save(conversation("b", "doc", 2))
    await store.delete("a")
    expect((await store.list()).map(item => item.id)).toEqual(["b"])

    const changes: unknown[] = []
    store.addEventListener("change", event => changes.push((event as CustomEvent).detail))
    await store.clear()
    expect(await store.list()).toEqual([])
    expect(changes).toContainEqual({ids: "all", remote: false, cleared: true})
  })

  it("keeps session-only history in memory", async () => {
    const store = new AIConversationStore({indexedDB: null, mode: "session", channel: null})
    expect(store.saves).toBe(false)
    await store.save(conversation("a", "doc", 1))
    expect((await store.get("a"))?.title).toBe("Chat a")
  })
})

describe("conversation titles", () => {
  it("titles a chat after the first line of its first question, cut at a word", () => {
    expect(conversationTitle("  Plan a lesson\nabout volcanoes", "New chat")).toBe("Plan a lesson")
    expect(conversationTitle("", "notes.pdf")).toBe("notes.pdf")
    const long = conversationTitle("Write an interactive worksheet about the water cycle for a fifth grade class with three tasks", "")
    expect(long.endsWith("…")).toBe(true)
    expect(long.length).toBeLessThanOrEqual(61)
    expect(long).not.toMatch(/\s…$/)
  })
})

describe("title models", () => {
  it("names chats with the provider's cheap model, or the chat's own model when the account lacks it", async () => {
    const {aiTitleModel} = await import("./ai-models")
    expect(aiTitleModel({preset: "claude", models: []}, "claude-opus-5-5")).toEqual({model: "claude-haiku-5-5", effort: "low"})
    expect(aiTitleModel({preset: "openai", models: ["gpt-6.2-sol"]}, "gpt-6.2-sol")).toEqual({model: "gpt-6.2-sol", effort: "low"})
    expect(aiTitleModel({preset: "ollama", models: []}, "llama4")).toEqual({model: "llama4", effort: undefined})
  })
})
