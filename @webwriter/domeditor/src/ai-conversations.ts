/**
 * Saved AI chats. Conversations stay in the application window's IndexedDB (or only in memory
 * when the user keeps history for the session), never in the document, collaboration or exports.
 * Each conversation is linked to the document it was started in. Attachment contents are kept apart
 * from the conversations, so listing them stays light. Tabs of the same browser tell each other
 * about changes and about answers they are streaming.
 */
import type {AIChatAttachment, AINativeTurn} from "./ai-chat-types"
import type {AIReasoningDisplay} from "./ai-models"
import type {AIEffort} from "./ai-provider"

export type AIUserMessage = {id: string, role: "user", text: string, attachments: AIChatAttachment[]}
export type AIAssistantMessage = {
  id: string
  role: "assistant"
  providerId: string
  model: string
  text: string
  /** Reasoning as the model shows it: summary sections, or the raw chain of thought as one section. */
  reasoning: string[]
  reasoningDisplay: AIReasoningDisplay | null
  thinkingStarted?: number
  thinkingEnded?: number
  status: "waiting" | "thinking" | "writing" | "done" | "stopped" | "error"
  error?: string
  stopReason?: string
  /** Provider data replayed with the next request, such as encrypted or signed reasoning. */
  native?: AINativeTurn
}
export type AIConversationMessage = AIUserMessage | AIAssistantMessage

export type AIConversation = {
  id: string
  title: string
  /** The document's settings ID, or a temporary key while a new document is unsaved. */
  documentKey: string
  createdAt: number
  updatedAt: number
  /** The model last used, chosen again when the conversation is opened. */
  providerId?: string
  model?: string
  effort?: AIEffort
  messages: AIConversationMessage[]
}
export type AIConversationSummary = Pick<AIConversation, "id" | "title" | "documentKey" | "createdAt" | "updatedAt">

export type AIHistoryMode = "persistent" | "session"
export const AI_HISTORY_MODE_STORAGE_KEY = "webwriter.ai.history.v1"

type StoredAttachment = Omit<AIChatAttachment, "data">
type StoredConversation = Omit<AIConversation, "messages"> & {
  messages: (AIAssistantMessage | (Omit<AIUserMessage, "attachments"> & {attachments: StoredAttachment[]}))[]
}
type StoredAttachmentData = {id: string, conversationId: string, data: string}

/** Where conversations are kept. */
interface ConversationBackend {
  list(): Promise<StoredConversation[]>
  get(id: string): Promise<{conversation: StoredConversation, data: Map<string, string>} | undefined>
  put(conversation: StoredConversation, attachments: StoredAttachmentData[]): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

const clone = <T>(value: T): T => structuredClone(value)

class MemoryBackend implements ConversationBackend {
  private readonly conversations = new Map<string, StoredConversation>()
  private readonly attachments = new Map<string, StoredAttachmentData>()

  async list() { return [...this.conversations.values()].map(clone) }

  async get(id: string) {
    const conversation = this.conversations.get(id)
    if(!conversation) return undefined
    const data = new Map([...this.attachments.values()].filter(item => item.conversationId === id).map(item => [item.id, item.data]))
    return {conversation: clone(conversation), data}
  }

  async put(conversation: StoredConversation, attachments: StoredAttachmentData[]) {
    this.conversations.set(conversation.id, clone(conversation))
    for(const attachment of attachments) this.attachments.set(attachment.id, attachment)
  }

  async delete(id: string) {
    this.conversations.delete(id)
    for(const [key, item] of this.attachments) if(item.conversationId === id) this.attachments.delete(key)
  }

  async clear() {
    this.conversations.clear()
    this.attachments.clear()
  }
}

const DATABASE = "webwriter-ai-conversations"
const CONVERSATIONS = "conversations", ATTACHMENTS = "attachments"

const requestResult = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
const transactionDone = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve()
  transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error("The AI history could not be saved"))
})

class IndexedDBBackend implements ConversationBackend {
  private database: Promise<IDBDatabase> | undefined

  constructor(private readonly factory: IDBFactory) {}

  private open() {
    return this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(DATABASE, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if(!db.objectStoreNames.contains(CONVERSATIONS)) db.createObjectStore(CONVERSATIONS, {keyPath: "id"})
        if(!db.objectStoreNames.contains(ATTACHMENTS)) db.createObjectStore(ATTACHMENTS, {keyPath: "id"})
          .createIndex("conversationId", "conversationId")
      }
      request.onsuccess = () => {
        // Another tab upgrading the database closes this connection; the next call reopens it.
        request.result.onversionchange = () => { request.result.close(); this.database = undefined }
        resolve(request.result)
      }
      request.onerror = () => { this.database = undefined; reject(request.error) }
      request.onblocked = () => reject(new Error("Close other WebWriter tabs to update the AI history"))
    })
  }

  async list() {
    const db = await this.open()
    return requestResult(db.transaction(CONVERSATIONS, "readonly").objectStore(CONVERSATIONS).getAll() as IDBRequest<StoredConversation[]>)
  }

  async get(id: string) {
    const db = await this.open()
    const transaction = db.transaction([CONVERSATIONS, ATTACHMENTS], "readonly")
    const conversation = await requestResult(transaction.objectStore(CONVERSATIONS).get(id) as IDBRequest<StoredConversation | undefined>)
    if(!conversation) return undefined
    const items = await requestResult(transaction.objectStore(ATTACHMENTS).index("conversationId").getAll(id) as IDBRequest<StoredAttachmentData[]>)
    return {conversation, data: new Map(items.map(item => [item.id, item.data]))}
  }

  async put(conversation: StoredConversation, attachments: StoredAttachmentData[]) {
    const db = await this.open()
    const transaction = db.transaction([CONVERSATIONS, ATTACHMENTS], "readwrite")
    transaction.objectStore(CONVERSATIONS).put(conversation)
    for(const attachment of attachments) transaction.objectStore(ATTACHMENTS).put(attachment)
    await transactionDone(transaction)
  }

  async delete(id: string) {
    const db = await this.open()
    const transaction = db.transaction([CONVERSATIONS, ATTACHMENTS], "readwrite")
    transaction.objectStore(CONVERSATIONS).delete(id)
    const keys = await requestResult(transaction.objectStore(ATTACHMENTS).index("conversationId").getAllKeys(id))
    for(const key of keys) transaction.objectStore(ATTACHMENTS).delete(key)
    await transactionDone(transaction)
  }

  async clear() {
    const db = await this.open()
    const transaction = db.transaction([CONVERSATIONS, ATTACHMENTS], "readwrite")
    transaction.objectStore(CONVERSATIONS).clear()
    transaction.objectStore(ATTACHMENTS).clear()
    await transactionDone(transaction)
  }
}

const readMode = (): AIHistoryMode => {
  try { return globalThis.localStorage?.getItem(AI_HISTORY_MODE_STORAGE_KEY) === "session" ? "session" : "persistent" }
  catch { return "persistent" }
}

type ChannelMessage =
  | {type: "change", ids: string[]}
  | {type: "clear"}
  | {type: "streaming", id: string, active: boolean}

/** How long another tab's streaming notice holds without being renewed. */
const STREAMING_LEASE_MS = 10_000

export type AIConversationChange = {ids: string[] | "all", remote: boolean, cleared?: boolean}

/**
 * The application window's saved conversations. Dispatches "change" (detail: AIConversationChange)
 * when conversations change here or in another tab, "relink" (detail: {from, to}) when a document's
 * conversations move to its new ID, and "streaming" when another tab starts or stops an answer.
 */
export class AIConversationStore extends EventTarget {
  private backend: ConversationBackend
  private readonly persistent: ConversationBackend | null
  private readonly session = new MemoryBackend()
  private readonly savedAttachments = new Set<string>()
  private readonly channel: BroadcastChannel | null
  private readonly remoteStreams = new Map<string, number>()
  private modeValue: AIHistoryMode

  constructor(options: {indexedDB?: IDBFactory | null, mode?: AIHistoryMode, channel?: string | null} = {}) {
    super()
    const factory = options.indexedDB === undefined ? globalThis.indexedDB : options.indexedDB
    this.persistent = factory ? new IndexedDBBackend(factory) : null
    this.modeValue = options.mode ?? readMode()
    this.backend = this.modeValue === "persistent" && this.persistent ? this.persistent : this.session
    const name = options.channel === undefined ? "webwriter-ai-conversations" : options.channel
    this.channel = name && typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null
    this.channel?.addEventListener("message", event => this.receive(event.data as ChannelMessage))
  }

  get mode() { return this.modeValue }

  /** Whether conversations outlast the session: off when the user chose so or the browser has no IndexedDB. */
  get saves() { return this.backend === this.persistent }

  /** Switches between saving conversations and keeping them for this session only. Turning saving off
   * deletes the saved conversations; the ones open now stay until the tab closes. */
  async setMode(mode: AIHistoryMode) {
    if(mode === this.modeValue) return
    try { globalThis.localStorage?.setItem(AI_HISTORY_MODE_STORAGE_KEY, mode) }
    catch { /* The choice lasts this session. */ }
    this.modeValue = mode
    const previous = this.backend
    const next = mode === "persistent" && this.persistent ? this.persistent : this.session
    if(previous === next) return
    // Conversations of this session move along, so nothing open disappears.
    for(const stored of await previous.list()) {
      const entry = await previous.get(stored.id)
      if(entry) await next.put(entry.conversation, [...entry.data].map(([id, data]) => ({id, conversationId: stored.id, data})))
    }
    if(previous === this.persistent) await previous.clear()
    this.backend = next
    this.savedAttachments.clear()
    this.emit({ids: "all", remote: false})
  }

  async list(): Promise<AIConversationSummary[]> {
    const conversations = await this.backend.list()
    return conversations
      .filter(conversation => conversation.messages.length)
      .map(({id, title, documentKey, createdAt, updatedAt}) => ({id, title, documentKey, createdAt, updatedAt}))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** The most recently changed conversation of a document. */
  async latest(documentKey: string) {
    const summary = (await this.list()).find(item => item.documentKey === documentKey)
    return summary ? this.get(summary.id) : undefined
  }

  async get(id: string): Promise<AIConversation | undefined> {
    const entry = await this.backend.get(id)
    if(!entry) return undefined
    const {conversation, data} = entry
    for(const key of data.keys()) this.savedAttachments.add(key)
    return {
      ...conversation,
      messages: conversation.messages.map(message => message.role === "user"
        ? {...message, attachments: message.attachments.map(attachment => ({...attachment, data: data.get(attachment.id) ?? ""}))}
        : message),
    }
  }

  /** Saves a conversation. Attachment contents are written once; later saves only update the messages. */
  async save(conversation: AIConversation) {
    const attachments: StoredAttachmentData[] = []
    const stored: StoredConversation = {
      ...conversation,
      messages: conversation.messages.map(message => {
        if(message.role !== "user") return message
        return {...message, attachments: message.attachments.map(({data, ...attachment}) => {
          if(!this.savedAttachments.has(attachment.id)) attachments.push({id: attachment.id, conversationId: conversation.id, data})
          return attachment
        })}
      }),
    }
    await this.backend.put(clone(stored), attachments)
    for(const attachment of attachments) this.savedAttachments.add(attachment.id)
    this.emit({ids: [conversation.id], remote: false})
    this.post({type: "change", ids: [conversation.id]})
  }

  async delete(id: string) {
    await this.backend.delete(id)
    this.emit({ids: [id], remote: false})
    this.post({type: "change", ids: [id]})
  }

  async clear() {
    await this.backend.clear()
    this.savedAttachments.clear()
    this.emit({ids: "all", remote: false, cleared: true})
    this.post({type: "clear"})
  }

  /** Moves a document's conversations to the ID it got when it was first saved or saved under a new name.
   * Listeners update the conversations they hold at once; saved ones follow. */
  async relink(from: string, to: string) {
    if(from === to) return
    this.dispatchEvent(new CustomEvent("relink", {detail: {from, to}}))
    const ids: string[] = []
    for(const stored of await this.backend.list()) {
      if(stored.documentKey !== from) continue
      const entry = await this.backend.get(stored.id)
      if(!entry) continue
      await this.backend.put({...entry.conversation, documentKey: to}, [])
      ids.push(stored.id)
    }
    if(ids.length) {
      this.emit({ids, remote: false})
      this.post({type: "change", ids})
    }
  }

  /** Tells other tabs that this tab is answering in a conversation; repeat while it streams. */
  announceStreaming(id: string, active: boolean) {
    this.post({type: "streaming", id, active})
  }

  /** Whether another tab is answering in this conversation now. */
  streamingElsewhere(id: string) {
    const since = this.remoteStreams.get(id)
    return since !== undefined && Date.now() - since < STREAMING_LEASE_MS
  }

  private emit(detail: AIConversationChange) {
    this.dispatchEvent(new CustomEvent<AIConversationChange>("change", {detail}))
  }

  private post(message: ChannelMessage) {
    // Session-only history is not shared: other tabs cannot read it.
    if(!this.saves) return
    try { this.channel?.postMessage(message) }
    catch { /* Other tabs pick changes up when they reload. */ }
  }

  private receive(message: ChannelMessage) {
    if(!this.saves || !message || typeof message !== "object") return
    if(message.type === "change" && Array.isArray(message.ids)) this.emit({ids: message.ids.filter(id => typeof id === "string"), remote: true})
    else if(message.type === "clear") {
      this.savedAttachments.clear()
      this.emit({ids: "all", remote: true, cleared: true})
    }
    else if(message.type === "streaming" && typeof message.id === "string") {
      if(message.active) this.remoteStreams.set(message.id, Date.now())
      else this.remoteStreams.delete(message.id)
      this.dispatchEvent(new CustomEvent("streaming", {detail: {id: message.id}}))
    }
  }
}

/** A short title from the first question: its first line, cut at a word. */
export function conversationTitle(text: string, fallback: string) {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ").trim()
  if(!line) return fallback
  if(line.length <= 60) return line
  const cut = line.slice(0, 60)
  return `${cut.slice(0, cut.lastIndexOf(" ") > 30 ? cut.lastIndexOf(" ") : 60).trimEnd()}…`
}

/** The application window's one conversation store. */
export const sharedAIConversationStore = new AIConversationStore()
