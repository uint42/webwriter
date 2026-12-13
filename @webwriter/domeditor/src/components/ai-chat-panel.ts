import {LitElement, css, html, nothing} from "lit"
import {unsafeHTML} from "lit/directives/unsafe-html.js"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import {repeat} from "lit/directives/repeat.js"
import {classMap} from "lit/directives/class-map.js"
import plusIcon from "@tabler/icons/outline/plus.svg?raw"
import arrowUpIcon from "@tabler/icons/outline/arrow-up.svg?raw"
import stopIcon from "@tabler/icons/filled/player-stop.svg?raw"
import xIcon from "@tabler/icons/outline/x.svg?raw"
import chevronRight from "@tabler/icons/outline/chevron-right.svg?raw"
import fileTextIcon from "@tabler/icons/outline/file-text.svg?raw"
import pdfIcon from "@tabler/icons/outline/file-type-pdf.svg?raw"
import alertIcon from "@tabler/icons/outline/alert-triangle.svg?raw"
import newChatIcon from "@tabler/icons/outline/message-plus.svg?raw"
import retryIcon from "@tabler/icons/outline/refresh.svg?raw"
import sparklesIcon from "@tabler/icons/outline/sparkles.svg?raw"
import chevronDown from "@tabler/icons/outline/chevron-down.svg?raw"
import pencilIcon from "@tabler/icons/outline/pencil.svg?raw"
import trashIcon from "@tabler/icons/outline/trash.svg?raw"
import copyIcon from "@tabler/icons/outline/copy.svg?raw"
import checkIcon from "@tabler/icons/outline/check.svg?raw"
import searchIcon from "@tabler/icons/outline/search.svg?raw"
import {aiChatSystemPrompt, generateAIChatTitle, streamAIChat, type AIChatAttachment, type AIChatTurn, aiProtocol} from "../ai-chat"
import {AIProviderError} from "../ai-chat-types"
import {aiModelInfo, aiProviderModels, aiTitleModel, resolveAIModelEffort, type AIModelInfo} from "../ai-models"
import {
  conversationTitle, sharedAIConversationStore, type AIAssistantMessage, type AIConversation, type AIConversationChange,
  type AIConversationMessage, type AIConversationStore, type AIConversationSummary, type AIUserMessage,
} from "../ai-conversations"
import {isAIEffort, sharedAIProviderStore, type AIEffort, type AIProviderConfig, type AIProviderStore} from "../ai-provider"
import {StreamingMarkdown, loadMarkdownMath} from "../ai-markdown"
import {SiteLanguageController, t} from "../site-language"
import "./ai-model-picker"
import {aiMarkdownStyles} from "./ai-markdown.styles"

const icon = (svg: string) => unsafeSVG(svg)

type UserMessage = AIUserMessage
type AssistantMessage = AIAssistantMessage
type ChatMessage = AIConversationMessage

const SELECTION_KEY = "webwriter.ai.chat.v1"
type StoredSelection = {providerId?: string, model?: string, efforts?: Record<string, AIEffort>}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_PDF_BYTES = 32 * 1024 * 1024
const MAX_TEXT_BYTES = 1024 * 1024
const textExtensions = /\.(?:txt|md|markdown|csv|tsv|json|jsonc|xml|html?|css|js|mjs|ts|tsx|jsx|py|java|c|cpp|h|cs|go|rs|rb|php|sh|ya?ml|toml|ini|tex|bib|sql|svg|log|srt|vtt)$/i
const imageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])

const readStored = (): StoredSelection => {
  try { return JSON.parse(localStorage.getItem(SELECTION_KEY) ?? "{}") as StoredSelection }
  catch { return {} }
}
const writeStored = (value: StoredSelection) => {
  try { localStorage.setItem(SELECTION_KEY, JSON.stringify(value)) }
  catch { /* Storage unavailable: the choice lasts this session. */ }
}

const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const base64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for(let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

const formatBytes = (size: number) => size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`

const attachmentKind = (file: File): AIChatAttachment["kind"] | null => {
  if(imageTypes.has(file.type)) return "image"
  if(file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf"
  if(file.type.startsWith("text/") || /json|xml|javascript|yaml|csv/.test(file.type) || textExtensions.test(file.name)) return "text"
  return null
}

/** The heading of the latest summary section, or its last sentence: what the model is thinking about now. */
export function currentReasoningTitle(sections: readonly string[]) {
  const section = [...sections].reverse().find(text => text.trim())?.trim() ?? ""
  const headings = [...section.matchAll(/^(?:\*\*(.+?)\*\*|#{1,6}\s+(.+))\s*$/gm)]
  const heading = headings.at(-1)
  if(heading) return (heading[1] ?? heading[2]).trim()
  const paragraph = section.split(/\n\s*\n/).at(-1)?.replace(/\s+/g, " ").trim() ?? ""
  return paragraph.replace(/[*_`#]/g, "")
}

/** An image attachment's contents as a Blob, for an object URL. */
const attachmentBlob = (attachment: AIChatAttachment) => {
  const binary = atob(attachment.data)
  const bytes = new Uint8Array(binary.length)
  for(let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], {type: attachment.mimeType})
}

/** Starting points shown in an empty chat; clicking one puts its prompt in the message box. */
const STARTER_PROMPTS: readonly {label: string, prompt: string}[] = [
  {label: "Suggest a design", prompt: "Suggest a design for the whole document and apply it: choose a fitting document theme on the body (font, text, link and accent colors, background) and give headings, notes, figures and widgets a calm, consistent look with WebWriter's style options. Keep the content as it is."},
  {label: "Add media", prompt: "Add media where they help learners understand this document: graphics, formulas, tables and fitting widgets such as charts, maps or timelines. Embed images, audio, video or websites only from addresses in the document or my attachments, never invented ones."},
  {label: "Make it interactive", prompt: "Make this document interactive: turn content that suits it into widgets, and after each part add tasks that let learners check their understanding, with correct answers and helpful feedback. Keep the existing text."},
  {label: "Improve the structure", prompt: "Improve the structure of this document: a clear title, a short introduction with learning goals, headings in order, short paragraphs, lists where they help, and a summary at the end. Keep the content and widgets."},
  {label: "Simplify the language", prompt: "Rewrite the text of this document in clear, simple language for the learners: short sentences, and popups that explain key terms. Keep the facts and the structure, and leave the widgets unchanged."},
  {label: "Add a summary", prompt: "Add a short summary of the key points at the end of this document, and a details block with further background for learners who want more."},
]

/** Saves a streaming answer at most this often, so a reload loses little of it. */
const STREAM_SAVE_INTERVAL_MS = 2000

const seconds = (message: AssistantMessage) => message.thinkingStarted
  ? Math.max(1, Math.round(((message.thinkingEnded ?? Date.now()) - message.thinkingStarted) / 1000)) : 0

/**
 * The AI chat in the editor's sidebar: conversations with any configured provider, streamed with
 * the model's reasoning, rendered as Markdown with code and math, with attachments the selected
 * model can read. Conversations are saved (ai-conversations.ts) and linked to the open document;
 * the history lists them. An answer keeps streaming when the user opens another conversation.
 */
export class AIChatPanel extends LitElement {
  static properties = {
    documentKey: {attribute: false},
    conversation: {state: true},
    revision: {state: true},
    history: {state: true},
    historyOpen: {state: true},
    historyQuery: {state: true},
    renamingId: {state: true},
    renameText: {state: true},
    deletingId: {state: true},
    copiedId: {state: true},
    draft: {state: true},
    attachments: {state: true},
    providers: {state: true},
    providerId: {state: true},
    model: {state: true},
    effort: {state: true},
    notice: {state: true},
    dragging: {state: true},
    expanded: {state: true},
  }

  store: AIProviderStore = sharedAIProviderStore
  conversations: AIConversationStore = sharedAIConversationStore
  /** The open document's settings ID, or a temporary key while it is unsaved. */
  documentKey = ""
  private conversation: AIConversation = this.blankConversation()
  /** Advances when a streamed answer changes, to render it. */
  private revision = 0
  private history: AIConversationSummary[] = []
  private historyOpen = false
  private historyQuery = ""
  private renamingId = ""
  private renameText = ""
  private deletingId = ""
  private copiedId = ""
  /** Answers streaming in this tab, by conversation. */
  private readonly streams = new Map<string, AbortController>()
  /** Conversations held in memory: the open one and those still streaming. */
  private readonly live = new Map<string, AIConversation>()
  private loadSequence = 0
  private draft = ""
  private attachments: AIChatAttachment[] = []
  private providers: AIProviderConfig[] = []
  private providerId = ""
  private model = ""
  private effort: AIEffort | "" = ""
  private notice = ""
  private dragging = false
  /** Reasoning blocks the user opened. */
  private expanded = new Set<string>()
  private dragDepth = 0
  private stickToBottom = true
  private frame = 0
  private readonly renderers = new Map<string, StreamingMarkdown>()
  private readonly attachmentURLs = new Map<string, string>()
  protected readonly locale = new SiteLanguageController(this)

  static styles = [aiMarkdownStyles, css`
    :host {
      position: relative; display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 0;
      color: #2f3742; background: #f2f2f2; font: .8125rem/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
      container-type: inline-size;
    }
    button {font: inherit; color: inherit}
    svg {display: block; width: 100%; height: 100%}
    [hidden] {display: none !important}

    .messages {
      flex: 1; min-height: 0; overflow-y: auto; overflow-anchor: none; padding: .75rem .85rem 1rem; scrollbar-gutter: stable;
      /* Text scrolling under the message box fades out instead of being cut off. */
      /* The scrollbar column stays solid. */
      mask-image: linear-gradient(to bottom, #000 calc(100% - 1.25rem), transparent), linear-gradient(#000, #000);
      mask-size: calc(100% - var(--scrollbar-width, 0px)) 100%, var(--scrollbar-width, 0px) 100%;
      mask-position: left top, right top;
      mask-repeat: no-repeat;
    }
    /* The toolbox around the chat turns off text selection for its controls. */
    .thread {-webkit-user-select: text; user-select: text}
    .thread {display: flex; flex-direction: column; gap: .5rem; max-width: 48rem; margin: 0 auto}

    /* The title's text lines up with the messages (.85rem in, less the button's own .45rem padding),
       the new chat button with the message box's edge. */
    .header {display: flex; align-items: center; gap: .25rem; flex: 0 0 auto; padding: .5rem .6rem .6rem .4rem}
    .history-button {
      display: inline-flex; align-items: center; gap: .3rem; min-width: 0; max-width: 100%; height: 1.75rem; padding: 0 .45rem;
      border: 0; border-radius: .45rem; background: transparent; cursor: pointer; font-weight: 600; color: #2f3742;
    }
    .history-button:hover, .history-button[aria-expanded="true"] {background: #e4e7eb}
    .history-button .chevron {width: .85rem; height: .85rem; flex: 0 0 auto; color: #7d8998}
    .history-title {overflow: hidden; text-overflow: ellipsis; white-space: nowrap}
    .header-spacer {flex: 1}
    .new-chat {
      display: inline-flex; align-items: center; gap: .3rem; flex: 0 0 auto; height: 1.75rem; padding: 0 .5rem 0 .4rem;
      border: 0; border-radius: .45rem; background: transparent; color: #526b86; cursor: pointer; font: inherit; font-size: .78rem;
    }
    .new-chat svg {width: 1rem; height: 1rem}
    .new-chat:hover:not(:disabled) {background: #e4e7eb; color: #2f3742}
    .new-chat:disabled {color: #a3adb9; cursor: default}
    .new-chat:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}

    .history {
      position: fixed; inset: auto; margin: 0; padding: 0; box-sizing: border-box; display: none; flex-direction: column;
      max-height: min(28rem, calc(100dvh - 6rem)); border: 1px solid #d5dde7; border-radius: .75rem; overflow: hidden;
      color: #2f3742; background: #fff; box-shadow: 0 .75rem 2rem rgb(15 23 42 / 18%), 0 .1rem .3rem rgb(15 23 42 / 8%);
      font: .8rem/1.35 system-ui, sans-serif;
    }
    .history:popover-open {display: flex}
    .history-tools {display: flex; flex-direction: column; gap: .375rem; padding: .375rem}
    .history-search {display: flex; align-items: center; gap: .4rem; box-sizing: border-box; height: 2rem; padding: 0 .55rem; border: 1px solid #dbe2ea; border-radius: .5rem}
    .history-search:focus-within {border-color: #b4c0ce}
    .history-search svg {width: .9rem; height: .9rem; color: #7d8998; flex: 0 0 auto}
    .history-search input {flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; font: inherit; color: inherit; background: transparent}
    .history-list {flex: 1; min-height: 0; overflow-y: auto; padding: 0 .375rem .375rem}
    .history-row {position: relative; display: flex; align-items: center; border-radius: .45rem}
    .history-row:hover, .history-row:focus-within {background: #eef3f9}
    .history-row[aria-current="true"] {background: #e6effa}
    .history-open {
      flex: 1; min-width: 0; display: flex; align-items: center; gap: .4rem; padding: .4rem .5rem; border: 0; border-radius: .45rem;
      background: transparent; cursor: pointer; text-align: left;
    }
    .history-open:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}
    .history-open .history-title {flex: 1}
    .history-actions {display: none; gap: .1rem; padding-right: .25rem}
    .history-row:hover .history-actions, .history-row:focus-within .history-actions {display: flex}
    .history-actions button {display: grid; place-items: center; width: 1.5rem; height: 1.5rem; padding: .25rem; border: 0; border-radius: .35rem; background: transparent; color: #64748b; cursor: pointer}
    .history-actions button:hover {background: #dfe6ef; color: #2f3742}
    .history-actions button.danger:hover {color: #a23a2c}
    .history-row input {flex: 1; min-width: 0; margin: .2rem; padding: .25rem .4rem; border: 1px solid #b4c0ce; border-radius: .35rem; font: inherit; outline: 0}
    .history-confirm {flex: 1; display: flex; align-items: center; gap: .4rem; padding: .3rem .5rem; color: #8a2d22}
    .history-confirm span {flex: 1}
    .history-confirm button {padding: .15rem .5rem; border: 1px solid #c8d2df; border-radius: .35rem; background: #fff; cursor: pointer; font-size: .72rem}
    .history-confirm button.danger {border-color: #d9a29a; color: #8a2d22}
    .history-empty {padding: 1.25rem .75rem; color: #64748b; text-align: center}

    .actions {display: flex; gap: .1rem; margin-top: .125rem; opacity: 0; transition: var(--ww-ui-transition, opacity 120ms ease)}
    .assistant:hover .actions, .assistant:focus-within .actions, .assistant.latest .actions {opacity: 1}
    /* The row keeps its height while a button is hidden, so nothing moves when an answer ends. */
    .actions {min-height: 1.5rem}
    .actions button[hidden] {display: none}
    .actions button {display: grid; place-items: center; width: 1.5rem; height: 1.5rem; padding: .275rem; border: 0; border-radius: .4rem; background: transparent; color: #64748b; cursor: pointer}
    .actions button:hover {background: #e4e7eb; color: #2f3742}
    .actions button:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}

    /* Fills the message area exactly (its padding included), so an empty chat does not scroll. */
    .empty {display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .4rem; box-sizing: border-box; min-height: 100%; padding: 1rem; text-align: center; color: #64748b}
    .empty .mark {width: 2rem; height: 2rem; color: #3977c7; opacity: .85}
    .empty h2 {margin: .25rem 0 0; font-size: 1rem; font-weight: 600; color: #2f3742}
    .empty p {margin: 0; max-width: 22rem}
    .empty button {margin-top: .5rem; padding: .4rem .8rem; border: 1px solid #c8d2df; border-radius: .5rem; background: #fff; cursor: pointer; font-size: .78rem}
    .empty button:hover {border-color: #3977c7}
    .prompts {display: flex; flex-wrap: wrap; justify-content: center; gap: .35rem; margin-top: .6rem; max-width: 24rem}
    .empty .prompts button {
      box-sizing: border-box; max-width: 100%; margin: 0; padding: .25rem .65rem; border: 1px solid #bdd5ef; border-radius: 999px;
      color: #163f70; background: #fff; font: inherit; font-size: .74rem; line-height: 1.3; cursor: pointer;
    }
    .empty .prompts button:hover {border-color: #93b9e8; background: #eaf3fd}
    .empty .prompts button:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}

    .user {display: flex; flex-direction: column; align-items: flex-end; gap: .35rem}
    .bubble {
      max-width: min(85%, 36rem); padding: .5rem .8rem; border-radius: 1.1rem 1.1rem .35rem 1.1rem;
      background: #e2e5e9; white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .user-attachments {display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .35rem; max-width: 85%}
    .user-attachments img {display: block; max-width: 9rem; max-height: 7rem; border-radius: .6rem; border: 1px solid #e1e7ee; object-fit: cover}

    .assistant {min-width: 0}
    .assistant .markdown {overflow-wrap: anywhere}
    .waiting {display: inline-flex; gap: .25rem; padding: .35rem 0}
    .waiting span {width: .4rem; height: .4rem; border-radius: 50%; background: #9aa9bb; animation: var(--ww-ui-animation, pulse 1.2s ease-in-out infinite)}
    .waiting span:nth-child(2) {animation-delay: .15s}
    .waiting span:nth-child(3) {animation-delay: .3s}
    @keyframes pulse {0%, 80%, 100% {opacity: .25; transform: scale(.8)} 40% {opacity: 1; transform: scale(1)}}

    .reasoning {margin: 0 0 .4rem; color: #64748b}
    .reasoning-toggle {
      display: inline-flex; align-items: center; gap: .35rem; max-width: 100%; min-width: 0; padding: .1rem .2rem .1rem 0;
      border: 0; background: transparent; cursor: pointer; text-align: left; color: inherit;
    }
    .reasoning-toggle:disabled {cursor: default}
    .reasoning-toggle:hover:not(:disabled) {color: #2f3742}
    .reasoning-toggle:focus-visible {outline: 2px solid #3977c7; border-radius: .3rem}
    .reasoning-toggle .chevron {width: .85rem; height: .85rem; flex: 0 0 auto; transition: var(--ww-ui-transition, transform 150ms ease)}
    .reasoning-toggle[aria-expanded="true"] .chevron {transform: rotate(90deg)}
    .reasoning-title {overflow: hidden; text-overflow: ellipsis; white-space: nowrap}
    .reasoning-title.live {
      background: linear-gradient(90deg, #64748b 0%, #64748b 40%, #b7c2cf 50%, #64748b 60%, #64748b 100%);
      background-size: 250% 100%; -webkit-background-clip: text; background-clip: text; color: transparent;
      animation: var(--ww-ui-animation, shimmer 2.2s linear infinite);
    }
    @keyframes shimmer {from {background-position: 100% 0} to {background-position: -150% 0}}
    .spinner {
      flex: 0 0 auto; width: .8rem; height: .8rem; box-sizing: border-box; border: 2px solid #c8d2df; border-top-color: #3977c7;
      border-radius: 50%; animation: var(--ww-ui-animation, spin .8s linear infinite);
    }
    @keyframes spin {to {transform: rotate(360deg)}}
    .reasoning-body {
      margin: .35rem 0 .2rem .4rem; padding: .1rem 0 .1rem .75rem; border-left: 2px solid #d7dce2;
      color: #64748b; font-size: .78rem; max-height: 18rem; overflow-y: auto;
    }
    .reasoning-body.raw {white-space: pre-wrap; overflow-wrap: anywhere}

    .error {display: flex; gap: .5rem; align-items: flex-start; margin-top: .4rem; padding: .5rem .65rem; border: 1px solid #f1c7c2; border-radius: .6rem; background: #fdf3f2; color: #8a2d22}
    .error svg {width: 1rem; height: 1rem; flex: 0 0 auto; margin-top: .1rem}
    .error-text {flex: 1; min-width: 0; overflow-wrap: anywhere}
    .error button, .retry {display: inline-flex; align-items: center; gap: .3rem; padding: .15rem .5rem; border: 1px solid currentColor; border-radius: .4rem; background: transparent; cursor: pointer; font-size: .75rem}
    .retry svg {width: .8rem; height: .8rem}
    .stop-note {margin-top: .3rem; font-size: .75rem; color: #7d8998}

    .composer-area {padding: 0 .6rem .6rem}
    .notice {display: flex; align-items: center; gap: .4rem; margin: 0 .2rem .35rem; font-size: .75rem; color: #8a5a00}
    .notice svg {width: .9rem; height: .9rem; flex: 0 0 auto}
    .notice button {margin-left: auto; width: 1rem; height: 1rem; padding: 0; border: 0; background: transparent; cursor: pointer; color: inherit}
    form {
      display: flex; flex-direction: column; border: 1px solid #c8d2df; border-radius: 1rem; background: #fff;
      box-shadow: 0 .1rem .35rem rgb(15 23 42 / 6%); transition: var(--ww-ui-transition, border-color 120ms ease, box-shadow 120ms ease);
    }
    form:focus-within {border-color: #b4c0ce}
    .chips {display: flex; flex-wrap: wrap; gap: .35rem; padding: .5rem .5rem 0}
    .chip {
      position: relative; display: inline-flex; align-items: center; gap: .4rem; max-width: 12rem; height: 2.4rem; padding: 0 1.6rem 0 .3rem;
      border: 1px solid #dbe2ea; border-radius: .6rem; background: #f7f9fb; font-size: .72rem;
    }
    .chip.unsupported {border-color: #e8b65c; background: #fff8eb}
    .chip img {width: 1.9rem; height: 1.9rem; border-radius: .4rem; object-fit: cover}
    .chip .file-icon {display: grid; place-items: center; width: 1.9rem; height: 1.9rem; padding: .35rem; box-sizing: border-box; border-radius: .4rem; background: #e6edf5; color: #526b86}
    .chip-text {display: flex; flex-direction: column; min-width: 0; line-height: 1.2}
    .chip-name {overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500}
    .chip-size {color: #7d8998}
    .chip-remove {position: absolute; top: .25rem; right: .25rem; width: 1rem; height: 1rem; padding: .1rem; border: 0; border-radius: 50%; background: transparent; cursor: pointer; color: #7d8998}
    .chip-remove:hover {background: #e1e7ee; color: #2f3742}
    textarea {
      box-sizing: border-box; width: 100%; min-height: 2.6rem; max-height: 16rem; padding: .65rem .8rem .2rem;
      border: 0; outline: 0; resize: none; background: transparent; color: inherit; font: inherit; line-height: 1.45;
      field-sizing: content; overflow-y: auto;
    }
    textarea::placeholder {color: #8b97a6}
    .bar {display: flex; align-items: center; gap: .25rem; padding: .25rem .35rem .35rem}
    .bar-spacer {flex: 1}
    .icon-button {
      display: grid; place-items: center; width: 1.75rem; height: 1.75rem; flex: 0 0 auto; padding: .3rem; box-sizing: border-box;
      border: 0; border-radius: 50%; background: transparent; color: #526b86; cursor: pointer;
    }
    .icon-button:hover:not(:disabled) {background: #eef2f6; color: #2f3742}
    .icon-button:focus-visible, .send:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}
    .send {
      display: grid; place-items: center; width: 1.85rem; height: 1.85rem; flex: 0 0 auto; padding: .35rem; box-sizing: border-box;
      border: 0; border-radius: 50%; color: #fff; background: #3977c7; cursor: pointer; transition: var(--ww-ui-transition, background-color 120ms ease);
    }
    .send:hover:not(:disabled) {background: #1e4f87}
    .send:disabled {color: #8b97a6; background: #e0e5eb; cursor: default}
    .send.stop {background: #2f3742; padding: .45rem}
    .send.stop:hover {background: #111827}
    ai-model-picker {min-width: 0; flex: 0 1 auto}

    .drop-overlay {
      position: absolute; inset: .4rem; z-index: 5; display: grid; place-items: center; border: 2px dashed #3977c7; border-radius: 1rem;
      background: rgb(237 242 248 / 92%); color: #1e4f87; font-weight: 600; pointer-events: none;
    }
    input[type=file] {display: none}
  `]

  connectedCallback() {
    super.connectedCallback()
    this.store.addEventListener("change", this.syncProviders)
    this.conversations.addEventListener("change", this.handleConversationsChange)
    this.conversations.addEventListener("relink", this.handleRelink)
    this.conversations.addEventListener("streaming", this.handleRemoteStreaming)
    this.syncProviders()
    void this.showDocument(this.documentKey)
    // Answers rendered before the formula renderer arrived show TeX until this update.
    void loadMarkdownMath().then(() => this.requestUpdate())
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this.store.removeEventListener("change", this.syncProviders)
    this.conversations.removeEventListener("change", this.handleConversationsChange)
    this.conversations.removeEventListener("relink", this.handleRelink)
    this.conversations.removeEventListener("streaming", this.handleRemoteStreaming)
    cancelAnimationFrame(this.frame)
  }

  protected willUpdate(changed: Map<string, unknown>) {
    if(changed.has("documentKey") && changed.get("documentKey") !== undefined) void this.showDocument(this.documentKey)
  }

  // Conversations

  private get messages(): ChatMessage[] {
    return this.conversation.messages
  }

  /** Whether an answer is streaming in the open conversation, here or in another tab. */
  private get busy() {
    return this.streams.has(this.conversation.id) || this.conversations.streamingElsewhere(this.conversation.id)
  }

  private blankConversation(): AIConversation {
    const now = Date.now()
    return {id: uid(), title: "", documentKey: this.documentKey ?? "", createdAt: now, updatedAt: now, messages: []}
  }

  /** Opens the document's latest conversation, or a new one. */
  private async showDocument(key: string) {
    if(this.conversation.documentKey === key && (this.conversation.messages.length || !key)) return
    const sequence = ++this.loadSequence
    const latest = key ? await this.conversations.latest(key).catch(() => undefined) : undefined
    if(sequence !== this.loadSequence || this.documentKey !== key) return
    // A chat begun while this was loading stays open.
    if(this.conversation.messages.length && this.conversation.documentKey === key) return
    this.openConversation(latest ? this.live.get(latest.id) ?? latest : {...this.blankConversation(), documentKey: key})
  }

  private openConversation(conversation: AIConversation) {
    this.conversation = conversation
    // Only the open conversation and streaming ones stay in memory.
    for(const id of this.live.keys()) if(id !== conversation.id && !this.streams.has(id)) this.live.delete(id)
    this.live.set(conversation.id, conversation)
    this.expanded = new Set()
    this.notice = ""
    this.stickToBottom = true
    // The conversation goes on with the model it used last, if it is still available.
    const provider = this.providers.find(item => item.id === conversation.providerId)
    if(provider && conversation.model) {
      this.providerId = provider.id
      this.model = conversation.model
      this.applyEffort(conversation.effort)
    }
  }

  private async openSaved(id: string) {
    this.hideHistory()
    if(id === this.conversation.id) return
    const sequence = ++this.loadSequence
    const conversation = this.live.get(id) ?? await this.conversations.get(id).catch(() => undefined)
    if(sequence !== this.loadSequence || !conversation) return
    this.openConversation(conversation)
    this.focusComposer()
  }

  /** Saves a conversation that has messages. Saving fails quietly into a notice: the chat goes on. */
  private persist(conversation: AIConversation, touch = true) {
    if(!conversation.messages.length) return
    if(touch) conversation.updatedAt = Date.now()
    void this.conversations.save(conversation).catch(() => {
      if(conversation === this.conversation) this.notice = t("This conversation could not be saved in this browser.")
    })
  }

  private handleConversationsChange = (event: Event) => {
    const {ids, remote, cleared} = (event as CustomEvent<AIConversationChange>).detail
    if(this.historyOpen) void this.refreshHistory()
    if(cleared) {
      // All chats were deleted: the open one and those still answering go too.
      for(const controller of this.streams.values()) controller.abort()
      this.live.clear()
      this.openConversation(this.blankConversation())
      this.revokeUnusedImages()
      return
    }
    if(!remote) return
    // Another tab changed the open conversation: show its version unless this tab is answering in it.
    const id = this.conversation.id
    if((ids === "all" || ids.includes(id)) && !this.streams.has(id)) void this.reloadOpenConversation()
  }

  private async reloadOpenConversation() {
    const id = this.conversation.id, sequence = ++this.loadSequence
    const conversation = await this.conversations.get(id).catch(() => undefined)
    if(sequence !== this.loadSequence || this.conversation.id !== id) return
    if(conversation) {
      this.live.set(id, conversation)
      this.conversation = conversation
    }
    // Deleted elsewhere: what is on screen stays until the user moves on, but is no longer saved.
  }

  private handleRelink = (event: Event) => {
    const {from, to} = (event as CustomEvent<{from: string, to: string}>).detail
    for(const conversation of this.live.values()) if(conversation.documentKey === from) conversation.documentKey = to
  }

  private handleRemoteStreaming = () => this.requestUpdate()

  private newChat = () => {
    if(!this.messages.length) return this.focusComposer()
    this.openConversation(this.blankConversation())
    this.revokeUnusedImages()
    this.focusComposer()
  }

  /** Releases image previews no open conversation or draft shows. */
  private revokeUnusedImages() {
    const shown = new Set([
      ...this.attachments.map(attachment => attachment.id),
      ...[...this.live.values()].flatMap(conversation => conversation.messages.flatMap(message =>
        message.role === "user" ? message.attachments.map(attachment => attachment.id) : [])),
    ])
    for(const [id, url] of this.attachmentURLs) if(!shown.has(id)) {
      URL.revokeObjectURL(url)
      this.attachmentURLs.delete(id)
    }
  }

  // History

  private async refreshHistory() {
    this.history = await this.conversations.list().catch(() => [])
  }

  private toggleHistory = async () => {
    if(this.historyOpen) return this.hideHistory()
    this.historyQuery = ""
    this.renamingId = this.deletingId = ""
    await this.refreshHistory()
    this.historyOpen = true
    await this.updateComplete
    const popover = this.renderRoot.querySelector<HTMLElement>(".history")
    const anchor = this.renderRoot.querySelector<HTMLElement>(".header")
    if(!popover || !anchor) return
    try { popover.showPopover() }
    catch { return }
    const panel = this.getBoundingClientRect(), header = anchor.getBoundingClientRect()
    popover.style.left = `${panel.left + 8}px`
    popover.style.top = `${header.bottom + 4}px`
    popover.style.width = `${Math.max(240, panel.width - 16)}px`
    popover.querySelector<HTMLInputElement>(".history-search input")?.focus()
  }

  private hideHistory() {
    const popover = this.renderRoot.querySelector<HTMLElement>(".history")
    try { if(popover?.matches(":popover-open")) popover.hidePopover() }
    catch { /* Already closed. */ }
    this.historyOpen = false
  }

  private handleHistoryToggle = (event: Event) => {
    this.historyOpen = (event as ToggleEvent).newState === "open"
    if(!this.historyOpen) this.renamingId = this.deletingId = ""
  }

  private startRename(summary: AIConversationSummary) {
    this.deletingId = ""
    this.renamingId = summary.id
    this.renameText = summary.title
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLInputElement>(".history-row input")?.select())
  }

  private async commitRename() {
    const id = this.renamingId, title = this.renameText.trim()
    this.renamingId = ""
    if(!id || !title) return
    const conversation = this.live.get(id) ?? await this.conversations.get(id).catch(() => undefined)
    if(!conversation) return
    conversation.title = title
    // A new name does not move the conversation to the top of the history.
    this.persist(conversation, false)
    if(conversation === this.conversation) this.requestUpdate()
  }

  private async deleteConversation(id: string) {
    this.deletingId = ""
    this.streams.get(id)?.abort()
    this.live.delete(id)
    await this.conversations.delete(id).catch(() => undefined)
    if(id === this.conversation.id) this.openConversation(this.blankConversation())
    this.revokeUnusedImages()
  }

  /** Focuses the message box, as when the sidebar opens. */
  focusComposer() {
    this.renderRoot.querySelector<HTMLTextAreaElement>("textarea")?.focus()
  }

  private syncProviders = () => {
    this.providers = this.store.providers
    const stored = readStored()
    const current = this.providers.find(provider => provider.id === this.providerId)
    if(current && this.model) return this.applyEffort()
    const provider = this.providers.find(item => item.id === stored.providerId) ?? this.store.activeProvider ?? this.providers[0]
    if(!provider) {
      this.providerId = this.model = ""
      return
    }
    const {featured, more} = aiProviderModels(provider)
    const models = [...featured, ...more].map(model => model.id)
    this.providerId = provider.id
    this.model = stored.providerId === provider.id && stored.model ? stored.model
      : models.includes(provider.defaultModel) ? provider.defaultModel
      : (featured.find(model => model.recommended) ?? featured[0])?.id ?? provider.defaultModel ?? ""
    this.applyEffort()
  }

  private get provider() {
    return this.providers.find(provider => provider.id === this.providerId)
  }

  private get modelInfo(): AIModelInfo | undefined {
    const provider = this.provider
    return provider && this.model ? aiModelInfo(provider.preset, this.model) : undefined
  }

  private applyEffort(preferred: AIEffort | undefined = readStored().efforts?.[`${this.providerId}/${this.model}`]) {
    const info = this.modelInfo
    this.effort = info ? resolveAIModelEffort(info, isAIEffort(preferred) ? preferred : undefined) ?? "" : ""
  }

  private handleModelChange = (event: CustomEvent<{providerId: string, model: string}>) => {
    this.providerId = event.detail.providerId
    this.model = event.detail.model
    writeStored({...readStored(), providerId: this.providerId, model: this.model})
    this.applyEffort()
    this.focusComposer()
  }

  private handleEffortChange = (event: CustomEvent<{effort: AIEffort}>) => {
    this.effort = event.detail.effort
    const stored = readStored()
    writeStored({...stored, efforts: {...stored.efforts, [`${this.providerId}/${this.model}`]: event.detail.effort}})
  }

  private requestSettings = () => {
    this.dispatchEvent(new Event("ai-settings-request", {bubbles: true, composed: true}))
  }

  // Attachments

  private accepts(kind: AIChatAttachment["kind"], info = this.modelInfo) {
    if(kind === "text") return true
    if(!info) return false
    return kind === "image" ? Boolean(info.input?.image) : Boolean(info.input?.pdf)
  }

  private get acceptAttribute() {
    return [
      "text/*,.md,.csv,.json,.xml,.html,.css,.js,.ts,.py,.tex,.yaml,.yml,.svg",
      this.accepts("image") ? "image/png,image/jpeg,image/gif,image/webp" : "",
      this.accepts("pdf") ? "application/pdf,.pdf" : "",
    ].filter(Boolean).join(",")
  }

  private async addFiles(files: Iterable<File>) {
    const problems: string[] = []
    const added: AIChatAttachment[] = []
    const modelName = this.modelInfo?.name ?? t("This model")
    for(const file of files) {
      const kind = attachmentKind(file)
      if(!kind) { problems.push(`${file.name}: ${t("this file type cannot be attached")}`); continue }
      if(!this.accepts(kind)) { problems.push(`${modelName} ${kind === "image" ? t("cannot read images") : t("cannot read PDFs")}`); continue }
      const limit = kind === "image" ? MAX_IMAGE_BYTES : kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES
      if(file.size > limit) { problems.push(`${file.name}: ${t("larger than")} ${formatBytes(limit)}`); continue }
      try {
        const data = kind === "text" ? await file.text() : base64(await file.arrayBuffer())
        const attachment: AIChatAttachment = {id: uid(), name: file.name || t("Pasted image"), mimeType: kind === "pdf" ? "application/pdf" : file.type || "text/plain", size: file.size, kind, data}
        if(kind === "image") this.attachmentURLs.set(attachment.id, URL.createObjectURL(file))
        added.push(attachment)
      }
      catch {
        problems.push(`${file.name}: ${t("could not be read")}`)
      }
    }
    if(added.length) this.attachments = [...this.attachments, ...added]
    this.notice = [...new Set(problems)].join(". ")
    if(added.length) this.focusComposer()
  }

  private removeAttachment(id: string) {
    this.attachments = this.attachments.filter(attachment => attachment.id !== id)
    // Kept while a sent message still shows it.
    if(!this.messages.some(message => message.role === "user" && message.attachments.some(attachment => attachment.id === id))) {
      const url = this.attachmentURLs.get(id)
      if(url) URL.revokeObjectURL(url)
      this.attachmentURLs.delete(id)
    }
  }

  private chooseFiles = () => this.renderRoot.querySelector<HTMLInputElement>("input[type=file]")?.click()

  private handleFileInput = (event: Event) => {
    const input = event.target as HTMLInputElement
    void this.addFiles(input.files ?? [])
    input.value = ""
  }

  private handlePaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData?.files ?? []]
    if(!files.length) return
    event.preventDefault()
    void this.addFiles(files)
  }

  private hasFiles = (event: DragEvent) => [...event.dataTransfer?.types ?? []].includes("Files")

  private handleDragEnter = (event: DragEvent) => {
    if(!this.hasFiles(event)) return
    event.preventDefault()
    this.dragDepth++
    this.dragging = true
  }

  private handleDragOver = (event: DragEvent) => {
    if(!this.hasFiles(event)) return
    event.preventDefault()
    if(event.dataTransfer) event.dataTransfer.dropEffect = "copy"
  }

  private handleDragLeave = (event: DragEvent) => {
    if(!this.hasFiles(event)) return
    this.dragDepth = Math.max(0, this.dragDepth - 1)
    if(!this.dragDepth) this.dragging = false
  }

  private handleDrop = (event: DragEvent) => {
    if(!this.hasFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    this.dragDepth = 0
    this.dragging = false
    void this.addFiles(event.dataTransfer?.files ?? [])
  }

  // Sending

  private get unsupportedAttachments() {
    return this.attachments.filter(attachment => !this.accepts(attachment.kind))
  }

  private get canSend() {
    return !this.busy && Boolean(this.provider && this.model) && Boolean(this.draft.trim() || this.attachments.length)
      && !this.unsupportedAttachments.length
  }

  private handleKeydown = (event: KeyboardEvent) => {
    if(event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    if(this.canSend) void this.send()
  }

  private handleSubmit = (event: SubmitEvent) => {
    event.preventDefault()
    if(this.busy) this.stop()
    else if(this.canSend) void this.send()
  }

  private stop() {
    this.streams.get(this.conversation.id)?.abort()
  }

  private async send() {
    const conversation = this.conversation
    const text = this.draft.trim()
    const user: UserMessage = {id: uid(), role: "user", text, attachments: this.attachments}
    // A chat begun before the document was known belongs to it.
    if(!conversation.messages.length) conversation.documentKey = this.documentKey
    const first = !conversation.messages.length
    if(first) conversation.title = conversationTitle(text, this.attachments[0]?.name ?? t("New chat"))
    conversation.messages.push(user)
    if(first) void this.nameConversation(conversation, user)
    this.draft = ""
    this.attachments = []
    this.notice = ""
    this.stickToBottom = true
    await this.respond(conversation)
  }

  /** Answers the last question again, replacing the answer after it. */
  private regenerate(message: AssistantMessage) {
    const conversation = this.conversation
    if(this.busy || conversation.messages.at(-1) !== message) return
    conversation.messages.pop()
    this.stickToBottom = true
    void this.respond(conversation)
  }

  private async copy(message: AssistantMessage) {
    try {
      await navigator.clipboard.writeText(message.text)
      this.copiedId = message.id
      setTimeout(() => { if(this.copiedId === message.id) this.copiedId = "" }, 1500)
    }
    catch {
      this.notice = t("The answer could not be copied.")
    }
  }

  /** Gives a new chat a short title from a cheap model (aiTitleModel), in place of its first line.
   * Keeps the first line when naming fails, and a name the user gave in the meantime. */
  private async nameConversation(conversation: AIConversation, question: UserMessage) {
    const provider = this.provider
    if(!provider || !this.model) return
    const placeholder = conversation.title
    const {model, effort} = aiTitleModel(provider, this.model)
    let title = ""
    try {
      title = await generateAIChatTitle({
        provider, model, effort,
        apiKey: this.store.keyFor(provider) || undefined,
        fetch: this.store.fetchFor(provider),
        question: question.text,
        attachmentNames: question.attachments.map(attachment => attachment.name),
        signal: AbortSignal.timeout(30_000),
      })
    }
    catch { return }
    if(!title || conversation.title !== placeholder || conversation.messages[0]?.id !== question.id) return
    // A chat deleted meanwhile stays deleted.
    if(!this.live.has(conversation.id) && !await this.conversations.get(conversation.id).catch(() => undefined)) return
    conversation.title = title
    this.persist(conversation, false)
    this.requestUpdate()
  }

  /** Conversation turns for the provider; answers that failed or carry nothing are left out. */
  private turns(messages: readonly ChatMessage[], replay = true): AIChatTurn[] {
    return messages.flatMap((message): AIChatTurn[] => {
      if(message.role === "user") return [{role: "user", text: message.text, attachments: message.attachments}]
      if(message.status === "error" || !message.text && !message.native) return []
      // A stopped answer goes back as plain text: its reasoning is incomplete.
      return [{role: "assistant", text: message.text, ...replay && message.status === "done" && message.native ? {native: message.native} : {}}]
    })
  }

  private async respond(conversation: AIConversation) {
    const provider = this.provider
    if(!provider || !this.model || this.streams.has(conversation.id)) return
    const info = this.modelInfo
    const model = this.model, effort = this.effort || undefined
    const history = conversation.messages.slice()
    const assistant: AssistantMessage = {
      id: uid(), role: "assistant", providerId: provider.id, model, text: "", reasoning: [],
      reasoningDisplay: null, status: "waiting",
    }
    Object.assign(conversation, {providerId: provider.id, model, effort})
    conversation.messages.push(assistant)
    this.live.set(conversation.id, conversation)
    this.revision++
    const controller = new AbortController()
    this.streams.set(conversation.id, controller)
    this.persist(conversation)
    this.conversations.announceStreaming(conversation.id, true)
    let savedAt = Date.now()
    const endThinking = () => {
      if(assistant.thinkingStarted && !assistant.thinkingEnded) assistant.thinkingEnded = Date.now()
    }
    const attempt = (replay: boolean) => streamAIChat({
      provider,
      apiKey: this.store.keyFor(provider) || undefined,
      fetch: this.store.fetchFor(provider),
      model,
      effort,
      system: aiChatSystemPrompt(provider),
      turns: this.turns(history, replay),
      signal: controller.signal,
      onEvent: event => {
        switch(event.type) {
          case "thinking":
            if(!assistant.thinkingStarted) assistant.thinkingStarted = Date.now()
            assistant.reasoningDisplay ??= info?.reasoning === "raw" ? "raw" : "hidden"
            if(assistant.status === "waiting") assistant.status = "thinking"
            break
          case "reasoning-section":
            if(assistant.reasoning.at(-1)?.trim() !== "") assistant.reasoning.push("")
            break
          case "reasoning":
            if(!assistant.thinkingStarted) assistant.thinkingStarted = Date.now()
            // Summaries win: some providers send both kinds.
            if(assistant.reasoningDisplay !== "summary") assistant.reasoningDisplay = event.display
            if(!assistant.reasoning.length) assistant.reasoning.push("")
            assistant.reasoning[assistant.reasoning.length - 1] += event.delta
            if(assistant.status === "waiting") assistant.status = "thinking"
            break
          case "text":
            endThinking()
            assistant.text += event.delta
            assistant.status = "writing"
            break
        }
        if(Date.now() - savedAt > STREAM_SAVE_INTERVAL_MS) {
          savedAt = Date.now()
          this.persist(conversation)
          this.conversations.announceStreaming(conversation.id, true)
        }
        this.scheduleRender(conversation)
      },
    })
    try {
      let result
      try { result = await attempt(true) }
      catch(error) {
        // Replayed reasoning can stop being valid, for example after the key changed: send the
        // conversation again as plain text before anything of this answer arrived.
        const replayed = history.some(message => message.role === "assistant" && message.native)
        if(!(error instanceof AIProviderError && error.status === 400 && replayed && !assistant.text && !controller.signal.aborted)) throw error
        Object.assign(assistant, {reasoning: [], reasoningDisplay: null, thinkingStarted: undefined, thinkingEnded: undefined, status: "waiting"})
        result = await attempt(false)
      }
      endThinking()
      Object.assign(assistant, {
        status: "done",
        stopReason: result.stopReason,
        native: result.native === undefined ? undefined : {protocol: aiProtocol(provider), providerId: provider.id, model, data: result.native},
      })
    }
    catch(error) {
      endThinking()
      if(controller.signal.aborted) assistant.status = "stopped"
      else Object.assign(assistant, {status: "error", error: error instanceof Error ? error.message : String(error)})
    }
    finally {
      this.streams.delete(conversation.id)
      this.conversations.announceStreaming(conversation.id, false)
      this.persist(conversation)
      if(conversation !== this.conversation) this.live.delete(conversation.id)
      this.revision++
    }
  }

  /** Streamed pieces arrive faster than frames; render at most once per frame, and only the open conversation. */
  private scheduleRender(conversation: AIConversation) {
    if(this.frame || conversation !== this.conversation) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.revision++
    })
  }

  private handleScroll = (event: Event) => {
    const element = event.currentTarget as HTMLElement
    this.stickToBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 48
  }

  protected updated(changed: Map<string, unknown>) {
    if((changed.has("revision") || changed.has("conversation")) && this.stickToBottom) {
      const scroller = this.renderRoot.querySelector<HTMLElement>(".messages")
      if(scroller) scroller.scrollTop = scroller.scrollHeight
    }
  }

  // Rendering

  private toggleReasoning(id: string) {
    const expanded = new Set(this.expanded)
    if(expanded.has(id)) expanded.delete(id)
    else expanded.add(id)
    this.expanded = expanded
  }

  private renderReasoning(message: AssistantMessage) {
    if(!message.thinkingStarted) return nothing
    const live = message.status === "thinking"
    const text = message.reasoning.join("\n\n").trim()
    const expandable = Boolean(text)
    const open = expandable && this.expanded.has(message.id)
    const title = live
      ? message.reasoningDisplay === "summary" && currentReasoningTitle(message.reasoning) || t("Thinking…")
      : `${t("Thought for")} ${seconds(message)} s`
    const markdown = open && message.reasoningDisplay === "summary" ? this.markdown(`${message.id}:reasoning`, text, live) : ""
    return html`<div class="reasoning">
      <button class="reasoning-toggle" type="button" ?disabled=${!expandable} aria-expanded=${open}
        @click=${() => this.toggleReasoning(message.id)}>
        ${live ? html`<span class="spinner" aria-hidden="true"></span>` : nothing}
        <span class=${classMap({"reasoning-title": true, live})}>${title}</span>
        ${expandable ? html`<span class="chevron">${icon(chevronRight)}</span>` : nothing}
      </button>
      ${open ? message.reasoningDisplay === "summary"
        ? html`<div class="reasoning-body markdown">${unsafeHTML(markdown)}</div>`
        : html`<div class="reasoning-body raw">${text}</div>` : nothing}
    </div>`
  }

  private markdown(key: string, source: string, streaming: boolean) {
    let renderer = this.renderers.get(key)
    if(!renderer) this.renderers.set(key, renderer = new StreamingMarkdown())
    return renderer.render(source, streaming)
  }

  /** An object URL for an image attachment, made when it is first shown. */
  private imageURL(attachment: AIChatAttachment) {
    if(attachment.kind !== "image" || !attachment.data) return undefined
    let url = this.attachmentURLs.get(attachment.id)
    if(!url) {
      try { url = URL.createObjectURL(attachmentBlob(attachment)) }
      catch { return undefined }
      this.attachmentURLs.set(attachment.id, url)
    }
    return url
  }

  private renderAttachmentPreview(attachment: AIChatAttachment) {
    const url = this.imageURL(attachment)
    return attachment.kind === "image" && url
      ? html`<img src=${url} alt=${attachment.name}>`
      : html`<span class="file-icon">${icon(attachment.kind === "pdf" ? pdfIcon : fileTextIcon)}</span>`
  }

  private renderMessage(message: ChatMessage) {
    if(message.role === "user") return html`<div class="user">
      ${message.attachments.length ? html`<div class="user-attachments">${message.attachments.map(attachment => attachment.kind === "image" && this.imageURL(attachment)
        ? this.renderAttachmentPreview(attachment)
        : html`<span class="chip">${this.renderAttachmentPreview(attachment)}<span class="chip-text"><span class="chip-name">${attachment.name}</span><span class="chip-size">${formatBytes(attachment.size)}</span></span></span>`)}</div>` : nothing}
      ${message.text ? html`<div class="bubble">${message.text}</div>` : nothing}
    </div>`
    const streaming = message.status === "writing" || message.status === "thinking"
    const latest = this.messages.at(-1) === message
    const finished = message.status === "done" || message.status === "stopped"
    return html`<div class=${classMap({assistant: true, latest})}>
      ${this.renderReasoning(message)}
      ${message.status === "waiting" ? html`<div class="waiting" role="status" aria-label=${t("Waiting for the answer")}><span></span><span></span><span></span></div>` : nothing}
      ${message.text ? html`<div class="markdown" aria-busy=${streaming}>${unsafeHTML(this.markdown(message.id, message.text, streaming))}</div>` : nothing}
      ${message.status === "error" ? html`<div class="error" role="alert">${icon(alertIcon)}<span class="error-text">${message.error}</span>
        ${latest && !this.busy ? html`<button type="button" @click=${() => this.regenerate(message)}>${t("Retry")}</button>` : nothing}</div>` : nothing}
      ${message.status === "stopped" ? html`<div class="stop-note">${t("Stopped")}</div>` : nothing}
      ${message.status === "done" && message.stopReason ? html`<div class="stop-note">${
        /length|max_tokens|max_output_tokens/.test(message.stopReason) ? t("The answer reached the model's length limit.")
        : /refusal|safety|blocked|content_filter/.test(message.stopReason) ? t("The model declined to answer.")
        : `${t("The answer ended early")} (${message.stopReason}).`}</div>` : nothing}
      ${message.status === "error" ? nothing : html`<div class="actions">${finished ? html`
        ${message.text ? html`<button type="button" title=${this.copiedId === message.id ? t("Copied") : t("Copy")} aria-label=${t("Copy answer")}
          @click=${() => this.copy(message)}>${icon(this.copiedId === message.id ? checkIcon : copyIcon)}</button>` : nothing}
        ${latest && !this.busy ? html`<button type="button" title=${t("Regenerate")} aria-label=${t("Regenerate answer")}
          @click=${() => this.regenerate(message)}>${icon(retryIcon)}</button>` : nothing}` : nothing}
      </div>`}
    </div>`
  }

  private renderHistory() {
    const query = this.historyQuery.trim().toLowerCase()
    const items = this.history.filter(summary => summary.documentKey === this.documentKey
      && (!query || summary.title.toLowerCase().includes(query)))
    return html`<div class="history" popover="auto" @toggle=${this.handleHistoryToggle} aria-label=${t("Chat history")}>
      <div class="history-tools">
        <label class="history-search">${icon(searchIcon)}<input type="search" placeholder=${t("Search chats")} aria-label=${t("Search chats")}
          .value=${this.historyQuery} @input=${(event: Event) => { this.historyQuery = (event.target as HTMLInputElement).value }}></label>
      </div>
      <div class="history-list">
        ${items.length ? items.map(summary => this.renderHistoryRow(summary))
          : html`<div class="history-empty">${query ? t("No chats match your search.") : this.conversations.saves ? t("No chats yet.") : t("No chats in this session yet.")}</div>`}
      </div>
    </div>`
  }

  private renderHistoryRow(summary: AIConversationSummary) {
    const current = summary.id === this.conversation.id
    if(this.renamingId === summary.id) return html`<div class="history-row" aria-current=${current}>
      <input .value=${this.renameText} aria-label=${t("Chat name")}
        @input=${(event: Event) => { this.renameText = (event.target as HTMLInputElement).value }}
        @keydown=${(event: KeyboardEvent) => {
          if(event.key === "Enter") { event.preventDefault(); void this.commitRename() }
          else if(event.key === "Escape") { event.preventDefault(); event.stopPropagation(); this.renamingId = "" }
        }}
        @blur=${() => void this.commitRename()}>
    </div>`
    if(this.deletingId === summary.id) return html`<div class="history-row" aria-current=${current}>
      <div class="history-confirm"><span>${t("Delete this chat?")}</span>
        <button type="button" @click=${() => { this.deletingId = "" }}>${t("Cancel")}</button>
        <button class="danger" type="button" @click=${() => void this.deleteConversation(summary.id)}>${t("Delete")}</button>
      </div>
    </div>`
    return html`<div class="history-row" aria-current=${current}>
      <button class="history-open" type="button" title=${summary.title} @click=${() => void this.openSaved(summary.id)}>
        <span class="history-title">${summary.title || t("New chat")}</span>
        ${this.streams.has(summary.id) ? html`<span class="spinner" aria-label=${t("Answering")}></span>` : nothing}
      </button>
      <span class="history-actions">
        <button type="button" title=${t("Rename")} aria-label=${t("Rename chat")} @click=${() => this.startRename(summary)}>${icon(pencilIcon)}</button>
        <button class="danger" type="button" title=${t("Delete")} aria-label=${t("Delete chat")} @click=${() => { this.renamingId = ""; this.deletingId = summary.id }}>${icon(trashIcon)}</button>
      </span>
    </div>`
  }

  private renderEmpty() {
    if(!this.providers.length) return html`<div class="empty">
      <span class="mark">${icon(sparklesIcon)}</span>
      <h2>${t("Ask AI")}</h2>
      <p>${t("Add an AI provider and its API key to start chatting. Keys stay in this browser.")}</p>
      <button type="button" @click=${this.requestSettings}>${t("Open AI settings")}</button>
    </div>`
    return html`<div class="empty">
      <span class="mark">${icon(sparklesIcon)}</span>
      <h2>${t("Ask AI")}</h2>
      <p>${t("Plan, write and improve your learning resource. Attach files or images for the model to read.")}</p>
      <div class="prompts" role="group" aria-label=${t("Prompts for the whole document")}>
        ${STARTER_PROMPTS.map(item => html`<button type="button" title=${t(item.prompt)}
          @click=${() => this.useStarterPrompt(t(item.prompt))}>${t(item.label)}</button>`)}
      </div>
    </div>`
  }

  /** Puts a starter prompt in the message box, to send as it is or to adjust first. */
  private useStarterPrompt(prompt: string) {
    this.draft = prompt
    void this.updateComplete.then(() => {
      const field = this.renderRoot.querySelector<HTMLTextAreaElement>("form textarea")
      if(!field) return
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
      field.dispatchEvent(new Event("input"))
    })
  }

  render() {
    const elsewhere = !this.streams.has(this.conversation.id) && this.conversations.streamingElsewhere(this.conversation.id)
    const unsupported = this.unsupportedAttachments
    const modelName = this.modelInfo?.name ?? t("This model")
    const notice = unsupported.length
      ? `${modelName} ${unsupported.some(attachment => attachment.kind === "pdf") ? t("cannot read PDFs") : t("cannot read images")}. ${t("Remove the attachment or choose another model.")}`
      : elsewhere ? t("Another WebWriter tab is answering in this chat.")
      : this.notice
    return html`
      <div class="header">
        <button class="history-button" type="button" aria-haspopup="dialog" aria-expanded=${this.historyOpen}
          title=${t("Chat history")} @click=${this.toggleHistory}>
          <span class="history-title">${this.conversation.title || t("New chat")}</span>
          <span class="chevron">${icon(chevronDown)}</span>
        </button>
        <span class="header-spacer"></span>
        <button class="new-chat" type="button" ?disabled=${!this.messages.length} @click=${this.newChat}>${icon(newChatIcon)}${t("New chat")}</button>
      </div>
      ${this.renderHistory()}
      <div class="messages" @scroll=${this.handleScroll} role="log" aria-live="polite" aria-label=${t("AI chat")}>
        ${this.messages.length ? html`<div class="thread">${repeat(this.messages, message => message.id, message => this.renderMessage(message))}</div>`
          : this.renderEmpty()}
      </div>
      <div class="composer-area">
        ${notice ? html`<div class="notice" role="status">${icon(alertIcon)}<span>${notice}</span>
          ${unsupported.length ? nothing : html`<button type="button" aria-label=${t("Dismiss")} @click=${() => { this.notice = "" }}>${icon(xIcon)}</button>`}</div>` : nothing}
        <form data-ai-picker-anchor @submit=${this.handleSubmit}>
          ${this.attachments.length ? html`<div class="chips">${this.attachments.map(attachment => html`
            <span class=${classMap({chip: true, unsupported: !this.accepts(attachment.kind)})} title=${attachment.name}>
              ${this.renderAttachmentPreview(attachment)}
              <span class="chip-text"><span class="chip-name">${attachment.name}</span><span class="chip-size">${formatBytes(attachment.size)}</span></span>
              <button class="chip-remove" type="button" aria-label=${`${t("Remove")} ${attachment.name}`} @click=${() => this.removeAttachment(attachment.id)}>${icon(xIcon)}</button>
            </span>`)}</div>` : nothing}
          <textarea rows="1" .value=${this.draft} placeholder=${this.provider ? t("Ask anything…") : t("Add an AI provider in settings to start")}
            aria-label=${t("Message")} ?disabled=${!this.provider}
            @input=${(event: Event) => { this.draft = (event.target as HTMLTextAreaElement).value }}
            @keydown=${this.handleKeydown} @paste=${this.handlePaste}></textarea>
          <div class="bar">
            <button class="icon-button" type="button" title=${t("Attach files")} aria-label=${t("Attach files")}
              ?disabled=${!this.provider} @click=${this.chooseFiles}>${icon(plusIcon)}</button>
            <input type="file" multiple accept=${this.acceptAttribute} @change=${this.handleFileInput}>
            <ai-model-picker .providers=${this.providers} .providerId=${this.providerId} .model=${this.model} .effort=${this.effort}
              @ai-model-change=${this.handleModelChange} @ai-effort-change=${this.handleEffortChange}></ai-model-picker>
            <span class="bar-spacer"></span>
            ${this.streams.has(this.conversation.id)
              ? html`<button class="send stop" type="submit" title=${t("Stop")} aria-label=${t("Stop")}>${icon(stopIcon)}</button>`
              : html`<button class="send" type="submit" title=${t("Send")} aria-label=${t("Send")} ?disabled=${!this.canSend}>${icon(arrowUpIcon)}</button>`}
          </div>
        </form>
      </div>
      <div class="drop-overlay" ?hidden=${!this.dragging}>${t("Drop files to attach")}</div>
    `
  }

  protected firstUpdated() {
    // The bottom fade spares the scrollbar, whose width depends on the platform.
    const scroller = this.renderRoot.querySelector<HTMLElement>(".messages")!
    new ResizeObserver(() => scroller.style.setProperty("--scrollbar-width", `${scroller.offsetWidth - scroller.clientWidth}px`)).observe(scroller)
    // The whole panel accepts dropped files.
    this.addEventListener("dragenter", this.handleDragEnter)
    this.addEventListener("dragover", this.handleDragOver)
    this.addEventListener("dragleave", this.handleDragLeave)
    this.addEventListener("drop", this.handleDrop)
  }
}

if(!customElements.get("ai-chat-panel")) customElements.define("ai-chat-panel", AIChatPanel)

declare global {
  interface HTMLElementTagNameMap {
    "ai-chat-panel": AIChatPanel
  }
}
